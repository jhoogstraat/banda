//go:build linux

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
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
			for _, v := range to[corev1.Pod](o).Spec.Volumes {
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
			c.sandbox(k, to[sbv1.Sandbox](o))
		case "pods":
			if c.running[o.GetUID()] == nil {
				p := &pod{c: c, key: k, uid: o.GetUID(), spec: to[corev1.Pod](o).Spec, server: len(o.GetOwnerReferences()) == 0, stop: make(chan struct{})}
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

// delete deletes an object, with mu held: a pod once its process ended, all else at once.
func (c *cluster) delete(k key) {
	o := c.objects[k]
	if k.resource != "pods" {
		if k.resource == "persistentvolumeclaims" {
			go os.RemoveAll(volume(o.GetUID()))
		}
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

	// With c.mu held:
	pid      int // of its process, 0 when there is none
	env      []string
	status   corev1.PodStatus
	restarts int32
}

const image = "FAKEKUBE_IMAGE" // the variable with the name of the image all of this runs in

func volume(uid types.UID) string { return "/pods/volumes/" + string(uid) }
func (p *pod) dir() string        { return "/pods/" + string(p.uid) }
func (p *pod) memory() string     { return "/pods/memory/" + string(p.uid) } // a tmpfs
func (p *pod) addr() string       { return fmt.Sprintf("10.77.%d.%d", p.ip>>8, p.ip&255) }
func logFile(pod string) string   { return "/var/log/pods/" + filepath.Base(pod) + ".log" }

// run is the kubelet for one pod: from what it waits for to its removal.
func (p *pod) run() {
	defer func() {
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
	if want := p.spec.Containers[0].Image; want != os.Getenv(image) {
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
// its grace period, SIGKILL, which takes everything in its PID namespace along.
func (p *pod) ended(cmd *exec.Cmd) (deleted bool) {
	done := make(chan struct{})
	go func() {
		cmd.Wait()
		p.c.mu.Lock()
		p.pid = 0
		p.c.mu.Unlock()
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

// container is what podInit makes of itself.
type container struct {
	Name, Addr string
	Root       string      // a folder for its root filesystem
	Mounts     [][2]string // from, to
	Command    []string
}

// start starts the pod's process: this program in new namespaces, which becomes the container's command (podInit).
func (p *pod) start() (*exec.Cmd, error) {
	in := p.spec.Containers[0]
	env, err := p.environment(in)
	if err != nil {
		return nil, err
	}
	ct := container{Name: p.name, Addr: p.addr(), Command: slices.Concat(in.Command, in.Args)}
	if len(in.Command) == 0 {
		ct.Command = append([]string{"/usr/local/bin/runner"}, in.Args...) // the image's entrypoint
	}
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
		if err := folder(from); err != nil {
			return nil, err
		}
		ct.Mounts = append(ct.Mounts, [2]string{from, m.MountPath})
	}
	slices.SortStableFunc(ct.Mounts, func(a, b [2]string) int { return len(a[1]) - len(b[1]) }) // one inside another's folder after it
	ct.Root = filepath.Join(p.memory(), "root")
	if err := os.RemoveAll(ct.Root); err != nil { // a restarted container starts from the image again
		return nil, err
	}

	spec, err := json.Marshal(ct)
	if err != nil {
		return nil, err
	}
	out, err := os.OpenFile(logFile(p.name), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	defer out.Close()
	ready, network, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer ready.Close()
	defer network.Close()
	cmd := exec.Command("/proc/self/exe", string(spec))
	cmd.Env, cmd.Stdout, cmd.Stderr, cmd.ExtraFiles = env, out, out, []*os.File{ready}
	cmd.SysProcAttr = &syscall.SysProcAttr{Cloneflags: syscall.CLONE_NEWNS | syscall.CLONE_NEWPID | syscall.CLONE_NEWNET | syscall.CLONE_NEWUTS | syscall.CLONE_NEWIPC}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	link := fmt.Sprintf("pod%d", p.ip)
	if p.linked { // the last container's: the kernel gets to removing its namespace later
		exec.Command("ip", "link", "del", link).Run()
	}
	p.linked = true
	// podInit waits for ready to close.
	if err := ip(fmt.Sprintf("link add %s type veth peer name eth0 netns %d\nlink set %s master pods up", link, cmd.Process.Pid, link)); err != nil {
		cmd.Process.Kill()
		cmd.Wait()
		return nil, err
	}
	if p.server {
		if err := name(p.addr(), p.name); err != nil {
			log.Print(err)
		}
	}
	p.c.mu.Lock()
	p.pid, p.env = cmd.Process.Pid, env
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
	env := slices.DeleteFunc(os.Environ(), func(s string) bool { return strings.HasPrefix(s, image) })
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
		}
		env = append(env, e.Name+"="+e.Value)
	}
	return env, nil
}

// podInit is the pod's first process: it sets up the namespaces it was started in and becomes the container's
// command, which so is PID 1.
func podInit(spec string) error {
	var ct container
	if err := json.Unmarshal([]byte(spec), &ct); err != nil {
		return err
	}
	ready := os.NewFile(3, "ready")
	io.ReadAll(ready) // until the network is there
	ready.Close()
	if err := ip("link set lo up\naddr add " + ct.Addr + "/16 dev eth0\nlink set eth0 up\nroute add default via 10.77.0.1"); err != nil {
		return err
	}
	if err := root(ct); err != nil {
		return err
	}
	err := errors.Join(syscall.Sethostname([]byte(ct.Name)), os.Chdir("/home/banda"), syscall.Setgroups(nil), syscall.Setgid(1000), syscall.Setuid(1000))
	if err != nil {
		return err
	}
	path, err := exec.LookPath(ct.Command[0])
	if err != nil {
		return err
	}
	return syscall.Exec(path, ct.Command, os.Environ())
}

// root gives the process a root filesystem: the image with a layer of the container's own on top, and its volumes.
func root(ct container) error {
	if err := syscall.Mount("", "/", "", syscall.MS_REC|syscall.MS_PRIVATE, ""); err != nil {
		return err
	}
	upper, work, merged := ct.Root+"/upper", ct.Root+"/work", ct.Root+"/merged"
	for _, dir := range []string{upper, work, merged} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	if err := syscall.Mount("overlay", merged, "overlay", 0, "lowerdir=/,upperdir="+upper+",workdir="+work); err != nil {
		return fmt.Errorf("mount its root: %w", err)
	}
	// What is mounted here isn't in the layer below: devices, the network's files, this run's binaries (deploy/dev.sh).
	for _, path := range []string{"/dev", "/sys", "/etc/hosts", "/etc/resolv.conf", "/usr/local/bin/runner", "/usr/local/bin/claude"} {
		ct.Mounts = append(ct.Mounts, [2]string{path, path})
	}
	for _, m := range ct.Mounts {
		to := merged + m[1]
		if s, err := os.Stat(m[0]); err != nil {
			return err
		} else if s.IsDir() {
			err = os.MkdirAll(to, 0o755)
			if err != nil {
				return err
			}
		}
		if err := syscall.Mount(m[0], to, "", syscall.MS_BIND|syscall.MS_REC, ""); err != nil {
			return fmt.Errorf("mount %s: %w", m[1], err)
		}
	}
	return errors.Join(syscall.Mount("proc", merged+"/proc", "proc", 0, ""), os.Chdir(merged),
		syscall.PivotRoot(".", "."), syscall.Unmount(".", syscall.MNT_DETACH), os.Chdir("/"))
}

// setup makes what pods need: folders, and a network, a bridge translated to the container's address on the way out.
func setup() error {
	if err := errors.Join(os.MkdirAll("/pods/volumes", 0o755), os.MkdirAll("/pods/memory", 0o755), syscall.Mount("tmpfs", "/pods/memory", "tmpfs", 0, ""),
		os.MkdirAll("/var/log/pods", 0o755), os.WriteFile("/proc/sys/net/ipv4/ip_forward", []byte("1"), 0o644)); err != nil {
		return err
	}
	// An address of its own: a bridge without one takes the lowest of its pods', so it changes as they come and go, and
	// the others send to the old one for up to a minute.
	if err := ip("link add pods address 0a:00:0a:4d:00:01 type bridge\naddr add 10.77.0.1/16 dev pods\nlink set pods up"); err != nil {
		return err
	}
	return run("add table ip pods; add chain ip pods out { type nat hook postrouting priority 100; }; "+
		`add rule ip pods out ip saddr 10.77.0.0/16 oifname != "pods" masquerade`, "nft", "-f", "-")
}

// ip runs iproute2 commands, one a line.
func ip(commands string) error { return run(commands, "ip", "-batch", "-") }

func run(stdin, name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Stdin = strings.NewReader(stdin)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%s %s: %w: %s", name, stdin, err, out)
	}
	return nil
}

// name lets pods find a pod by its name.
func name(addr, pod string) error {
	f, err := os.OpenFile("/etc/hosts", os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = fmt.Fprintf(f, "%s %s\n", addr, pod)
	return err
}
