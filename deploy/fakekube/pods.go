package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	sbv1 "sigs.k8s.io/agent-sandbox/api/v1beta1"
)

// control is the controllers: it brings pods and claims in line with the Sandboxes after every change, deletes what
// lost its owner and starts new pods.
func (c *cluster) control() {
	c.mu.Lock()
	for ; ; c.changed.Wait() {
		for before := -1; before != c.version; { // until nothing is left to do
			before = c.version
			c.reconcile()
		}
	}
}

func (c *cluster) reconcile() {
	uids, claimed := map[types.UID]bool{}, map[key]bool{}
	for k, o := range c.objects {
		uids[o.GetUID()] = true
		if k.resource == "pods" {
			for _, v := range as[corev1.Pod](c, k).Spec.Volumes {
				if v.PersistentVolumeClaim != nil {
					claimed[key{"persistentvolumeclaims", k.ns, v.PersistentVolumeClaim.ClaimName}] = true
				}
			}
		}
	}
	for k, o := range c.objects {
		if refs := o.GetOwnerReferences(); len(refs) > 0 && !uids[refs[0].UID] {
			if !claimed[k] { // a claim stays while a pod has it mounted
				c.delete(k)
			}
			continue
		}
		switch k.resource {
		case "sandboxes":
			c.sandbox(k, as[sbv1.Sandbox](c, k))
		case "pods":
			if c.running[o.GetUID()] == nil {
				p := &pod{c: c, key: k, uid: o.GetUID(), spec: as[corev1.Pod](c, k).Spec, server: len(o.GetOwnerReferences()) == 0, stop: make(chan struct{})}
				p.ip, c.nextIP = c.nextIP, c.nextIP+1 // never used again: enough for 65000 pods
				c.running[p.uid] = p
				go p.run()
			}
		}
	}
}

// sandbox does what agent-sandbox's controller does for one Sandbox.
func (c *cluster) sandbox(k key, sb *sbv1.Sandbox) {
	podKey := key{"pods", k.ns, k.name}
	expired := sb.Spec.ShutdownTime != nil && time.Now().After(sb.Spec.ShutdownTime.Time)
	if expired && sb.Spec.ShutdownPolicy != nil && *sb.Spec.ShutdownPolicy == sbv1.ShutdownPolicyDelete {
		c.delete(k)
		return
	}
	if expired || sb.Spec.OperatingMode == sbv1.SandboxOperatingModeSuspended {
		if c.objects[podKey] != nil {
			c.delete(podKey)
		}
		return
	}
	own := func(kind, name string, spec any, labels map[string]string) *object {
		b, _ := json.Marshal(map[string]any{"apiVersion": "v1", "kind": kind, "metadata": map[string]any{"name": name}, "spec": spec})
		o := &object{}
		if err := o.UnmarshalJSON(b); err != nil {
			log.Print(err)
		}
		o.SetLabels(labels)
		o.SetOwnerReferences([]metav1.OwnerReference{{APIVersion: sbv1.GroupVersion.String(), Kind: "Sandbox", Name: k.name, UID: sb.UID, Controller: new(true)}})
		return o
	}
	spec := sb.Spec.PodTemplate.Spec.DeepCopy()
	for _, t := range sb.Spec.VolumeClaimTemplates {
		name := t.Name + "-" + k.name
		if claim := (key{"persistentvolumeclaims", k.ns, name}); c.objects[claim] == nil {
			c.save(mustParse("persistentvolumeclaims", claim), own("PersistentVolumeClaim", name, t.Spec, t.Labels))
		}
		spec.Volumes = append(spec.Volumes, corev1.Volume{Name: t.Name, VolumeSource: corev1.VolumeSource{
			PersistentVolumeClaim: &corev1.PersistentVolumeClaimVolumeSource{ClaimName: name}}})
	}
	if c.objects[podKey] == nil {
		c.save(mustParse("pods", podKey), own("Pod", k.name, spec, sb.Spec.PodTemplate.ObjectMeta.Labels))
	}
}

func mustParse(resource string, k key) request {
	r, _ := parse("/api/v1/namespaces/" + k.ns + "/" + resource + "/" + k.name)
	return r
}

// delete deletes an object, with mu held: a pod once its process ended, all else at once. A claim's folder stays until
// the run is over: no other claim gets it, and file by file it would keep a core of a Mac busy.
func (c *cluster) delete(k key) {
	o := c.objects[k]
	if k.resource != "pods" {
		c.remove(k)
		return
	}
	if o.GetDeletionTimestamp() != nil {
		return
	}
	now := metav1.Now()
	o.SetDeletionTimestamp(&now)
	c.put(k, o)
	if p := c.running[o.GetUID()]; p != nil {
		close(p.stop)
	} else {
		c.remove(k) // never seen by control
	}
}

// pod is one that has a process, or waits for what it needs to get one.
type pod struct {
	c *cluster
	key
	uid    types.UID
	spec   corev1.PodSpec
	server bool // no Sandbox's: others find it by its name, as through a Service
	ip     int
	stop   chan struct{} // closed when it is deleted
	linked bool          // it had a network link
	mounts [][2]string   // its volumes: the folder of each and where the container has it
	home   string        // its home folder, where that isn't /home/banda

	env []string // of its process, for exec

	// With c.mu held:
	pid      int // of its process, 0 when there is none; what its start sets above is read only while there is one
	status   corev1.PodStatus
	restarts int32
}

// Settings, from the environment, which pods get without these: the name of the image all of this runs in, the folder
// for the pods and their volumes, the one for their logs, and the address of the API.
const setting = "FAKEKUBE_"

var (
	image  = os.Getenv(setting + "IMAGE")
	node   = cmp.Or(os.Getenv(setting+"DIR"), "/pods")
	logs   = cmp.Or(os.Getenv(setting+"LOGS"), "/var/log/pods")
	listen = cmp.Or(os.Getenv(setting+"LISTEN"), ":6443")
)

func volume(uid types.UID) string { return node + "/volumes/" + string(uid) }
func (p *pod) dir() string        { return node + "/" + string(p.uid) }
func (p *pod) memory() string     { return node + "/memory/" + string(p.uid) }
func logFile(pod string) string   { return logs + "/" + filepath.Base(pod) + ".log" }

// run is the kubelet for one pod: from what it waits for to its removal.
func (p *pod) run() {
	defer func() {
		p.unmount()
		os.RemoveAll(p.dir())
		os.RemoveAll(p.memory())
		p.c.mu.Lock()
		defer p.c.mu.Unlock()
		delete(p.c.running, p.uid)
		p.c.remove(p.key)
	}()
	if len(p.spec.NodeSelector) > 0 {
		p.report(func(s *corev1.PodStatus) {
			s.Conditions = []corev1.PodCondition{{Type: corev1.PodScheduled, Status: corev1.ConditionFalse, Reason: corev1.PodReasonUnschedulable,
				Message: "0/1 nodes are available: 1 node(s) didn't match Pod's node affinity/selector."}}
		})
		<-p.stop
		return
	}
	p.report(func(s *corev1.PodStatus) {
		s.Conditions = []corev1.PodCondition{{Type: corev1.PodScheduled, Status: corev1.ConditionTrue}}
	})
	if want := p.spec.Containers[0].Image; want != image {
		p.waiting("ErrImagePull", fmt.Sprintf("failed to pull and unpack image %q: not found", want))
		select {
		case <-time.After(time.Second):
			p.waiting("ImagePullBackOff", fmt.Sprintf("Back-off pulling image %q", want))
			<-p.stop
		case <-p.stop:
		}
		return
	}
	for {
		backoff := time.Second
		cmd, err := p.start()
		if err != nil {
			p.waiting("CreateContainerConfigError", err.Error())
		} else {
			if p.ended(cmd) {
				return
			}
			backoff = p.exited(cmd.ProcessState)
		}
		select {
		case <-time.After(backoff):
		case <-p.stop:
			return
		}
	}
}

// report changes the pod's status.
func (p *pod) report(set func(*corev1.PodStatus)) {
	p.c.mu.Lock()
	defer p.c.mu.Unlock()
	p.status.Phase = corev1.PodPending
	set(&p.status)
	p.c.setStatus(p.key, p.status)
}

// container reports the state of the pod's one container.
func (p *pod) container(state corev1.ContainerState, last func(*corev1.ContainerStatus)) {
	p.report(func(s *corev1.PodStatus) {
		if len(s.ContainerStatuses) == 0 {
			s.ContainerStatuses = make([]corev1.ContainerStatus, 1)
		}
		cs := &s.ContainerStatuses[0]
		cs.Name, cs.Image, cs.State, cs.Ready, cs.RestartCount = p.spec.Containers[0].Name, p.spec.Containers[0].Image, state, state.Running != nil, p.restarts
		if last != nil {
			last(cs)
		}
		if state.Running != nil || p.restarts > 0 {
			s.Phase = corev1.PodRunning
		}
		if state.Running != nil {
			s.PodIP = p.addr()
			s.Conditions = []corev1.PodCondition{{Type: corev1.PodScheduled, Status: corev1.ConditionTrue}, {Type: corev1.PodReady, Status: corev1.ConditionTrue}}
		}
	})
}

func (p *pod) waiting(reason, message string) {
	p.container(corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: reason, Message: message}}, nil)
}

// exited reports the container's exit and how long until it restarts: at once the first time, then as the kubelet.
func (p *pod) exited(s *os.ProcessState) time.Duration {
	reason := "Error"
	if s.Success() {
		reason = "Completed"
	}
	p.restarts++
	backoff := time.Duration(0)
	if p.restarts > 1 {
		backoff = min(10*time.Second<<(p.restarts-2), 5*time.Minute)
	}
	p.container(corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: "CrashLoopBackOff", Message: "back-off " + backoff.String()}},
		func(cs *corev1.ContainerStatus) {
			cs.LastTerminationState.Terminated = &corev1.ContainerStateTerminated{ExitCode: int32(s.ExitCode()), Reason: reason, FinishedAt: metav1.Now()}
		})
	return backoff
}

// ended waits for the process and says whether that was because the pod is deleted: then it got SIGTERM and, after
// its grace period, SIGKILL. What it started ends with it.
func (p *pod) ended(cmd *exec.Cmd) (deleted bool) {
	done := make(chan struct{})
	go func() {
		cmd.Wait()
		p.c.mu.Lock()
		p.pid = 0
		p.c.mu.Unlock()
		p.reap()
		close(done)
	}()
	select {
	case <-done:
		return false
	case <-p.stop:
	}
	grace := 30 * time.Second
	if s := p.spec.TerminationGracePeriodSeconds; s != nil {
		grace = time.Duration(*s) * time.Second
	}
	cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-done:
	case <-time.After(grace):
		cmd.Process.Kill()
		<-done
	}
	return true
}

// start starts the pod's process, which becomes its container's command. How is up to the platform: node_linux.go,
// node_darwin.go.
func (p *pod) start() (*exec.Cmd, error) {
	in := p.spec.Containers[0]
	command := slices.Concat(in.Command, in.Args)
	if len(in.Command) == 0 {
		command = append([]string{entrypoint}, in.Args...)
	}
	p.mounts = nil
	for _, m := range in.VolumeMounts {
		i := slices.IndexFunc(p.spec.Volumes, func(v corev1.Volume) bool { return v.Name == m.Name })
		if i < 0 {
			return nil, fmt.Errorf("no volume %s", m.Name)
		}
		from := filepath.Join(p.dir(), "volumes", m.Name) // an emptyDir: with the pod
		if e := p.spec.Volumes[i].EmptyDir; e != nil && e.Medium == corev1.StorageMediumMemory {
			from = filepath.Join(p.memory(), m.Name)
		}
		if claim := p.spec.Volumes[i].PersistentVolumeClaim; claim != nil {
			p.c.mu.Lock()
			o := p.c.objects[key{"persistentvolumeclaims", p.ns, claim.ClaimName}]
			p.c.mu.Unlock()
			if o == nil {
				return nil, fmt.Errorf("persistentvolumeclaim %q not found", claim.ClaimName)
			}
			from = volume(o.GetUID())
		}
		from = folderIn(from, m.MountPath)
		if err := folder(from); err != nil {
			return nil, err
		}
		p.mounts = append(p.mounts, [2]string{from, m.MountPath})
	}
	slices.SortStableFunc(p.mounts, func(a, b [2]string) int { return len(a[1]) - len(b[1]) }) // one inside another's folder after it
	env, err := p.environment(in)
	if err != nil {
		return nil, err
	}
	root := filepath.Join(p.memory(), "root")
	if err := os.RemoveAll(root); err != nil { // a restarted container starts from the image again
		return nil, err
	}

	out, err := os.OpenFile(logFile(p.name), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	defer out.Close()
	cmd, err := p.launch(root, command, env, out)
	if err != nil {
		return nil, err
	}
	p.c.mu.Lock()
	p.pid = cmd.Process.Pid
	p.c.mu.Unlock()
	p.container(corev1.ContainerState{Running: &corev1.ContainerStateRunning{StartedAt: metav1.Now()}}, nil)
	return cmd, nil
}

// folder makes a volume's folder, which any user may write to, as local-path's are.
func folder(path string) error {
	if err := os.MkdirAll(path, 0o777); err != nil {
		return err
	}
	return os.Chmod(path, 0o777)
}

// environment is the image's, then what the container takes from Secrets, then its own.
func (p *pod) environment(in corev1.Container) ([]string, error) {
	env := slices.DeleteFunc(os.Environ(), func(s string) bool { return strings.HasPrefix(s, setting) })
	secret := func(name string) (map[string][]byte, bool) {
		p.c.mu.Lock()
		defer p.c.mu.Unlock()
		o := p.c.objects[key{"secrets", p.ns, name}]
		if o == nil {
			return nil, false
		}
		return to[corev1.Secret](o).Data, true
	}
	for _, from := range in.EnvFrom {
		if from.SecretRef == nil {
			continue
		}
		data, ok := secret(from.SecretRef.Name)
		if !ok && (from.SecretRef.Optional == nil || !*from.SecretRef.Optional) {
			return nil, fmt.Errorf("secret %q not found", from.SecretRef.Name)
		}
		for k, v := range data {
			env = append(env, k+"="+string(v))
		}
	}
	for _, e := range in.Env {
		if e.ValueFrom != nil && e.ValueFrom.SecretKeyRef != nil {
			ref := e.ValueFrom.SecretKeyRef
			data, _ := secret(ref.Name)
			v, ok := data[ref.Key]
			if !ok {
				return nil, fmt.Errorf("couldn't find key %s in Secret %s/%s", ref.Key, p.ns, ref.Name)
			}
			e.Value = string(v)
		} else {
			e.Value = p.path(e.Value)
		}
		env = append(env, e.Name+"="+e.Value)
	}
	return env, nil
}
