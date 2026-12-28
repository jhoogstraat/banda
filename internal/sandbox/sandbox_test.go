package sandbox

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/netip"
	"slices"
	"strings"
	"testing"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	k8stypes "k8s.io/apimachinery/pkg/types"
	kubefake "k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
	sbv1 "sigs.k8s.io/agent-sandbox/api/v1beta1"
	sbfake "sigs.k8s.io/agent-sandbox/clients/k8s/clientset/versioned/fake"

	"github.com/jhoogstraat/banda/internal/store"
)

// onOneNode is a ReadWriteOnce Claude volume.
var onOneNode = claudeVolume{claim: "claude"}

// The last envFrom source wins a duplicate key, so the order is what makes a
// user's own secret beat the team's, and the team's the admin's banda-git.
func TestEnvFromOrder(t *testing.T) {
	c := &Client{}
	for method, want := range map[string][]string{
		"subscription": {"banda-git", "banda-env-team", envSecret("alice")},
		"api_key":      {"banda-git", "banda-env-team", envSecret("alice"), authSecret("alice")},
	} {
		var got []string
		for _, f := range c.sandbox("t-1", onOneNode, store.Thread{ID: "1", OwnerID: "alice"}, method, nil, store.GitIdentity{}).Spec.PodTemplate.Spec.Containers[0].EnvFrom {
			got = append(got, f.SecretRef.Name)
		}
		if !slices.Equal(got, want) {
			t.Errorf("%s: envFrom %v, want %v", method, got, want)
		}
	}
}

func TestParseCIDRs(t *testing.T) {
	for in, want := range map[string]string{
		"":                              "",
		" , ":                           "",
		"10.20.0.0/16":                  "10.20.0.0/16",
		" 10.20.0.0/16 , 192.0.2.7/32,": "10.20.0.0/16 192.0.2.7/32",
		"fd00::/8":                      "fd00::/8",
	} {
		got, err := ParseCIDRs(in)
		if err != nil {
			t.Errorf("%q: %v", in, err)
			continue
		}
		var s []string
		for _, p := range got {
			s = append(s, p.String())
		}
		if strings.Join(s, " ") != want {
			t.Errorf("%q = %v, want %s", in, s, want)
		}
	}
	for in, want := range map[string]string{
		"10.20.0.0":              `"10.20.0.0" is not a CIDR`,
		"db.internal/32":         `"db.internal/32" is not a CIDR`,
		"10.20.0.0/33":           `"10.20.0.0/33" is not a CIDR`,
		"10.0.0.0/8;10.1.0.0/16": `"10.0.0.0/8;10.1.0.0/16" is not a CIDR`,
		"10.20.30.40/16":         `"10.20.30.40/16" has host bits set: did you mean 10.20.0.0/16?`,
	} {
		if _, err := ParseCIDRs(in); err == nil || !strings.HasPrefix(err.Error(), want) {
			t.Errorf("%q: error %v, want %s", in, err, want)
		}
	}
}

func TestParseSizes(t *testing.T) {
	s, err := ParseSizes(func(k string) string { return map[string]string{"SANDBOX_MEMORY": "16Gi", "LOGIN_CPU": "500m"}[k] })
	if err != nil {
		t.Fatal(err)
	}
	c := &Client{cfg: Config{Sizes: s}}
	sb := c.sandbox("t-1", onOneNode, store.Thread{ID: "1"}, "subscription", nil, store.GitIdentity{})
	lim := sb.Spec.PodTemplate.Spec.Containers[0].Resources.Limits
	if lim.Memory().String() != "16Gi" || lim.Cpu().String() != "4" || lim.StorageEphemeral().String() != "10Gi" {
		t.Errorf("thread limits %v", lim)
	}
	if got := sb.Spec.VolumeClaimTemplates[0].Spec.Resources.Requests.Storage().String(); got != "10Gi" {
		t.Errorf("home volume %s", got)
	}
	if got := c.loginSandbox("alice", onOneNode).Spec.PodTemplate.Spec.Containers[0].Resources.Limits.Cpu().String(); got != "500m" {
		t.Errorf("login cpu %s", got)
	}
	for env, want := range map[string]string{
		"SANDBOX_CPU=lots":        `SANDBOX_CPU: "lots" is not a Kubernetes quantity such as 4`,
		"SANDBOX_MEMORY=8G i":     `SANDBOX_MEMORY: "8G i" is not a Kubernetes quantity`,
		"LOGIN_MEMORY=64Mi":       "LOGIN_MEMORY: 64Mi is below the minimum of 128Mi",
		"SANDBOX_HOME_SIZE=0":     "SANDBOX_HOME_SIZE: 0 is below the minimum",
		"CLAUDE_VOLUME_SIZE=-1Gi": "CLAUDE_VOLUME_SIZE: -1Gi is below the minimum",
	} {
		k, v, _ := strings.Cut(env, "=")
		if _, err := ParseSizes(func(key string) string { return map[string]string{k: v}[key] }); err == nil || !strings.HasPrefix(err.Error(), want) {
			t.Errorf("%s: error %v, want %s", env, err, want)
		}
	}
}

// The policy adds the ranges to the chart's policies.yaml for every sandbox
// pod, egress only: policies add up, so nothing there is loosened.
func TestEgressPolicy(t *testing.T) {
	b, err := json.Marshal(egressPolicy([]netip.Prefix{netip.MustParsePrefix("10.20.0.0/16"), netip.MustParsePrefix("192.0.2.7/32")}))
	if err != nil {
		t.Fatal(err)
	}
	want := `{"kind":"NetworkPolicy","apiVersion":"networking.k8s.io/v1","metadata":{"name":"sandboxes-allow"},"spec":{` +
		`"podSelector":{"matchExpressions":[{"key":"banda.dev/sandbox","operator":"Exists"}]},` +
		`"egress":[{"to":[{"ipBlock":{"cidr":"10.20.0.0/16"}},{"ipBlock":{"cidr":"192.0.2.7/32"}}]}],"policyTypes":["Egress"]}}`
	if string(b) != want {
		t.Errorf("got  %s\nwant %s", b, want)
	}
}

// Resuming a suspended Sandbox must not delete the pod the controller creates
// for it: its runner may already have taken the thread's prompt. A pod from
// before is replaced.
func TestStartKeepsTheNewPod(t *testing.T) {
	for _, running := range []bool{false, true} {
		ctx := context.Background()
		sb := (&Client{}).sandbox("t-1", onOneNode, store.Thread{ID: "1", OwnerID: "alice"}, "subscription", nil, store.GitIdentity{})
		sb.Namespace = "ns"
		sbx := sbfake.NewSimpleClientset()
		sbx.AgentsV1beta1().Sandboxes("ns").Create(ctx, sb.DeepCopy(), metav1.CreateOptions{}) // suspended or running, it exists
		pod := func(uid string) *corev1.Pod {
			return &corev1.Pod{ObjectMeta: metav1.ObjectMeta{Name: "t-1", Namespace: "ns", UID: k8stypes.UID(uid)}}
		}
		objs := []runtime.Object{&corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "t-1-token", Namespace: "ns"}}}
		if running {
			objs = append(objs, pod("old"))
		}
		kube := kubefake.NewClientset(objs...)
		// The controller: a Running Sandbox without a pod gets one.
		sbx.PrependReactor("patch", "sandboxes", func(k8stesting.Action) (bool, runtime.Object, error) {
			kube.CoreV1().Pods("ns").Create(ctx, pod("new"), metav1.CreateOptions{})
			return false, nil, nil
		})
		c := &Client{cfg: Config{Namespace: "ns"}, sbx: sbx, kube: kube}
		if err := c.start(ctx, sb); err != nil {
			t.Fatal(err)
		}
		got, err := kube.CoreV1().Pods("ns").Get(ctx, "t-1", metav1.GetOptions{})
		if running && !apierrors.IsNotFound(err) {
			t.Errorf("the running pod was kept: %v", got.UID)
		}
		if !running && (err != nil || got.UID != "new") {
			t.Errorf("the controller's new pod was deleted: %v", err)
		}
	}
}

func TestCount(t *testing.T) {
	sb := func(name, mode string, labels map[string]string) *sbv1.Sandbox {
		return &sbv1.Sandbox{ObjectMeta: metav1.ObjectMeta{Name: name, Labels: labels},
			Spec: sbv1.SandboxSpec{OperatingMode: sbv1.SandboxOperatingMode(mode)}}
	}
	thread, login := map[string]string{"banda.dev/sandbox": "thread"}, map[string]string{"banda.dev/sandbox": "login"}
	c := &Client{cfg: Config{Namespace: "ns"}, sbx: sandboxes(t,
		sb("t-a", "Running", thread), sb("t-b", "Suspended", thread), sb("login-c", "", login), sb("other", "Running", nil))}
	running, suspended, err := c.Count(t.Context())
	if err != nil || running != 2 || suspended != 1 {
		t.Fatalf("running %d, suspended %d, %v; want 2, 1", running, suspended, err)
	}
}

// sandboxes is a fake clientset with these Sandboxes in namespace ns. Created
// through it: the fake tracker guesses their resource as "sandboxs".
func sandboxes(t *testing.T, list ...*sbv1.Sandbox) *sbfake.Clientset {
	c := sbfake.NewSimpleClientset() // NewClientset has no type information for Sandboxes
	for _, sb := range list {
		if _, err := c.AgentsV1beta1().Sandboxes("ns").Create(t.Context(), sb, metav1.CreateOptions{}); err != nil {
			t.Fatal(err)
		}
	}
	return c
}

// The first start creates the keys; later starts, and another API racing it,
// get the same ones.
func TestIdentityKeys(t *testing.T) {
	c := &Client{cfg: Config{Namespace: "ns"}, kube: kubefake.NewClientset()}
	made := 0
	first := func() (map[string][]byte, error) {
		made++
		return map[string][]byte{"1.pem": []byte(fmt.Sprint(made))}, nil
	}
	a, err := c.IdentityKeys(t.Context(), first)
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.IdentityKeys(t.Context(), first)
	if err != nil || made != 1 || string(a["1.pem"]) != "1" || string(b["1.pem"]) != "1" {
		t.Fatalf("got %q then %q (%v), made %d", a, b, err, made)
	}
}

// Identity tokens sit in memory in thread pods only; the signing keys are in
// no pod.
func TestIdentityVolumes(t *testing.T) {
	c := &Client{}
	thread := c.sandbox("t-1", onOneNode, store.Thread{ID: "1", OwnerID: "alice"}, "subscription", nil, store.GitIdentity{}).Spec.PodTemplate.Spec
	login := c.loginSandbox("alice", onOneNode).Spec.PodTemplate.Spec
	for name, spec := range map[string]corev1.PodSpec{"thread": thread, "login": login} {
		for _, v := range spec.Volumes {
			if v.Secret != nil || v.Projected != nil {
				t.Errorf("%s pod mounts a Secret: %+v", name, v)
			}
			if v.Name == "id-tokens" && name == "login" {
				t.Error("a login environment has an identity token volume")
			}
		}
		for _, f := range spec.Containers[0].EnvFrom {
			if f.SecretRef.Name == identitySecret {
				t.Errorf("%s pod has the signing keys in its environment", name)
			}
		}
	}
	v := thread.Volumes[slices.IndexFunc(thread.Volumes, func(v corev1.Volume) bool { return v.Name == "id-tokens" })]
	if v.EmptyDir == nil || v.EmptyDir.Medium != corev1.StorageMediumMemory {
		t.Errorf("identity tokens not in memory: %+v", v)
	}
	if !slices.ContainsFunc(thread.Containers[0].VolumeMounts, func(m corev1.VolumeMount) bool { return m.Name == "id-tokens" && m.MountPath == IDTokenDir }) ||
		!slices.ContainsFunc(thread.Containers[0].Env, func(e corev1.EnvVar) bool { return e.Name == "BANDA_ID_TOKEN_DIR" && e.Value == IDTokenDir }) {
		t.Error("thread pod lacks the identity token mount or BANDA_ID_TOKEN_DIR")
	}
}

// Users' forge tokens, the GitHub App's key and the GitLab applications'
// secrets stay with the API: no pod, thread or login, references their Secrets.
func TestPodsDontMountForgeSecrets(t *testing.T) {
	c := &Client{}
	for _, sb := range []any{
		c.sandbox("t-1", onOneNode, store.Thread{ID: "1", OwnerID: "alice"}, "api_key", []string{"X"}, store.GitIdentity{}),
		c.loginSandbox("alice", onOneNode),
	} {
		spec, _ := json.Marshal(sb)
		if s := string(spec); strings.Contains(s, ForgeSecret("alice", "github.com")) || strings.Contains(s, "banda-forge-") || strings.Contains(s, "banda-github-app") ||
			strings.Contains(s, ForgeSecret("alice", "gitlab.com")) || strings.Contains(s, "banda-gitlab-app") {
			t.Errorf("pod spec names a forge Secret: %s", s)
		}
	}
}

func TestParseNodeSelector(t *testing.T) {
	for in, want := range map[string]map[string]string{
		"":                              nil,
		" , ":                           nil,
		"kubernetes.io/hostname=node-1": {"kubernetes.io/hostname": "node-1"},
		" pool = banda , node-role.kubernetes.io/control-plane=": {"pool": "banda", "node-role.kubernetes.io/control-plane": ""},
	} {
		got, err := ParseNodeSelector(in)
		if err != nil {
			t.Errorf("%q: %v", in, err)
			continue
		}
		if !maps.Equal(got, want) || (got == nil) != (want == nil) {
			t.Errorf("%q = %v, want %v", in, got, want)
		}
	}
	for in, want := range map[string]string{
		"node-1":         `"node-1" is not a label=value pair`,
		"=node-1":        `"=node-1" is not a label=value pair`,
		"pool=bad value": `"pool=bad value" is not a label=value pair`,
		"pool=a,pool=b":  `label "pool" is named twice`,
		"not a key=v":    `"not a key=v" is not a label=value pair`,
	} {
		if _, err := ParseNodeSelector(in); err == nil || !strings.HasPrefix(err.Error(), want) {
			t.Errorf("%q: error %v, want %s", in, err, want)
		}
	}
}

// Thread and login environments both run only on the nodes the selector names.
func TestPodsKeepToTheNodeSelector(t *testing.T) {
	sel := map[string]string{"kubernetes.io/hostname": "node-1"}
	c := &Client{cfg: Config{NodeSelector: sel}}
	for name, p := range map[string]sbv1.PodTemplate{
		"thread": c.sandbox("t-1", onOneNode, store.Thread{ID: "1", OwnerID: "alice"}, "subscription", nil, store.GitIdentity{}).Spec.PodTemplate,
		"login":  c.loginSandbox("alice", onOneNode).Spec.PodTemplate,
	} {
		if !maps.Equal(p.Spec.NodeSelector, sel) {
			t.Errorf("%s: nodeSelector %v, want %v", name, p.Spec.NodeSelector, sel)
		}
	}
}

// The pods that mount a user's ReadWriteOnce Claude volume, threads and login,
// ask for the node of each other; another user's don't, nor do those of a
// volume that many nodes can mount.
func TestPodsOnAReadWriteOnceClaudeVolumeShareANode(t *testing.T) {
	c := &Client{}
	pods := []sbv1.PodTemplate{
		c.sandbox("t-1", onOneNode, store.Thread{ID: "1", OwnerID: "alice"}, "subscription", nil, store.GitIdentity{}).Spec.PodTemplate,
		c.sandbox("t-2", onOneNode, store.Thread{ID: "2", OwnerID: "alice"}, "subscription", nil, store.GitIdentity{}).Spec.PodTemplate,
		c.loginSandbox("alice", onOneNode).Spec.PodTemplate,
	}
	bob := c.sandbox("t-3", onOneNode, store.Thread{ID: "3", OwnerID: "bob"}, "subscription", nil, store.GitIdentity{}).Spec.PodTemplate
	key := c.sandbox("t-4", claudeVolume{}, store.Thread{ID: "4", OwnerID: "alice"}, "api_key", nil, store.GitIdentity{}).Spec.PodTemplate
	selects := func(p, of sbv1.PodTemplate) bool {
		terms := p.Spec.Affinity.PodAffinity.RequiredDuringSchedulingIgnoredDuringExecution
		if len(terms) != 1 || terms[0].TopologyKey != "kubernetes.io/hostname" {
			t.Fatalf("affinity: %+v", terms)
		}
		for k, v := range terms[0].LabelSelector.MatchLabels {
			if of.ObjectMeta.Labels[k] != v {
				return false
			}
		}
		return true
	}
	for i, p := range pods {
		for j, q := range pods {
			if !selects(p, q) {
				t.Errorf("pod %d doesn't select pod %d", i, j)
			}
		}
		if selects(p, bob) || selects(bob, p) {
			t.Errorf("pod %d and bob's select each other", i)
		}
		if selects(p, key) { // its node may be another than the volume's
			t.Errorf("pod %d selects a pod without the volume", i)
		}
	}
	shared := claudeVolume{claim: "claude", anyNode: true}
	for name, p := range map[string]sbv1.PodTemplate{
		"key":                       key,
		"thread on a shared volume": c.sandbox("t-1", shared, store.Thread{ID: "1", OwnerID: "alice"}, "subscription", nil, store.GitIdentity{}).Spec.PodTemplate,
		"login on a shared volume":  c.loginSandbox("alice", shared).Spec.PodTemplate,
	} {
		if p.Spec.Affinity != nil {
			t.Errorf("%s: affinity %+v", name, p.Spec.Affinity)
		}
	}
}

// Only a thread on the subscription mounts the volume with its owner's login.
// Another keeps Claude Code's config on its home volume, in a folder named
// after its owner.
func TestClaudeConfigDir(t *testing.T) {
	for method, claude := range map[string]claudeVolume{"subscription": onOneNode, "api_key": {}, AuthTeam: {}} {
		spec := (&Client{}).sandbox("t-1", claude, store.Thread{ID: "1", OwnerID: "alice"}, method, nil, store.GitIdentity{}).Spec.PodTemplate.Spec
		want := claudeDir
		if method != "subscription" {
			want = keyClaudeDir("alice")
		}
		for _, e := range spec.Containers[0].Env {
			if e.Name == "CLAUDE_CONFIG_DIR" && e.Value != want || e.Name == "BANDA_KEY_CLAUDE_DIR" && e.Value != keyClaudeDir("alice") {
				t.Errorf("%s: %s=%s", method, e.Name, e.Value)
			}
		}
		mounted := slices.ContainsFunc(spec.Volumes, func(v corev1.Volume) bool { return v.PersistentVolumeClaim != nil })
		if mounted != (method == "subscription") {
			t.Errorf("%s: a Claude volume is mounted: %v", method, mounted)
		}
	}
}

// A Claude volume is ReadWriteMany in the configured class, else
// ReadWriteOnce in the default one, and one made before the setting changed
// is taken for what it is.
func TestEnsureClaudeVolume(t *testing.T) {
	kube := kubefake.NewClientset()
	volume := func(class, owner string) (claudeVolume, corev1.PersistentVolumeClaimSpec) {
		c := &Client{cfg: Config{Namespace: "ns", ClaudeVolumeClass: class}, kube: kube}
		v, err := c.ensureClaudeVolume(t.Context(), owner)
		if err != nil {
			t.Fatal(err)
		}
		pvc, err := kube.CoreV1().PersistentVolumeClaims("ns").Get(t.Context(), v.claim, metav1.GetOptions{})
		if err != nil {
			t.Fatal(err)
		}
		return v, pvc.Spec
	}
	if v, spec := volume("", "alice"); v.anyNode || spec.StorageClassName != nil || spec.AccessModes[0] != corev1.ReadWriteOnce {
		t.Errorf("without a class: %+v, %+v", v, spec)
	}
	if v, spec := volume("nfs", "bob"); !v.anyNode || *spec.StorageClassName != "nfs" || spec.AccessModes[0] != corev1.ReadWriteMany {
		t.Errorf("with a class: %+v, %+v", v, spec)
	}
	if v, _ := volume("nfs", "alice"); v.anyNode {
		t.Error("alice's volume from before the class is taken for one that many nodes can mount")
	}
	if v, _ := volume("", "bob"); !v.anyNode {
		t.Error("bob's shared volume is taken for one that only one node can mount")
	}
}

func TestParseStorageClass(t *testing.T) {
	for in, want := range map[string]string{"": "", " nfs-csi ": "nfs-csi", "efs.csi.aws.com": "efs.csi.aws.com"} {
		if got, err := ParseStorageClass(in); err != nil || got != want {
			t.Errorf("%q = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := ParseStorageClass("NFS class"); err == nil || !strings.HasPrefix(err.Error(), `"NFS class" is not the name of a StorageClass`) {
		t.Errorf("error %v", err)
	}
}

// A restart takes the new pod template whole: what it leaves out is gone, and
// so is a scheduled deletion.
func TestStartReplacesThePodTemplate(t *testing.T) {
	ctx := t.Context()
	thread := store.Thread{ID: "1", OwnerID: "alice"}
	before := (&Client{cfg: Config{NodeSelector: map[string]string{"pool": "old"}}}).sandbox("t-1", onOneNode, thread, "subscription", nil, store.GitIdentity{})
	before.Namespace = "ns"
	before.Spec.ShutdownTime = new(metav1.Now())
	before.Spec.ShutdownPolicy = new(sbv1.ShutdownPolicyDelete)
	before.Spec.OperatingMode = sbv1.SandboxOperatingModeSuspended
	sbx := sbfake.NewSimpleClientset()
	if _, err := sbx.AgentsV1beta1().Sandboxes("ns").Create(ctx, before, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	c := &Client{cfg: Config{Namespace: "ns"}, sbx: sbx,
		kube: kubefake.NewClientset(&corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "t-1-token", Namespace: "ns"}})}
	if err := c.start(ctx, c.sandbox("t-1", claudeVolume{}, thread, "api_key", nil, store.GitIdentity{})); err != nil {
		t.Fatal(err)
	}
	sb, err := sbx.AgentsV1beta1().Sandboxes("ns").Get(ctx, "t-1", metav1.GetOptions{})
	if err != nil {
		t.Fatal(err)
	}
	pod := sb.Spec.PodTemplate
	if pod.Spec.Affinity != nil || pod.Spec.NodeSelector != nil || pod.ObjectMeta.Labels[userLabel] != "" {
		t.Errorf("left from before: affinity %v, node selector %v, labels %v", pod.Spec.Affinity, pod.Spec.NodeSelector, pod.ObjectMeta.Labels)
	}
	if sb.Spec.OperatingMode != sbv1.SandboxOperatingModeRunning || sb.Spec.ShutdownTime != nil || sb.Spec.ShutdownPolicy != nil {
		t.Errorf("mode %s, shutdown %v %v", sb.Spec.OperatingMode, sb.Spec.ShutdownTime, sb.Spec.ShutdownPolicy)
	}
}

// Only what can't resolve by itself fails a start; the rest is shown.
func TestPodWaiting(t *testing.T) {
	unschedulable := func(msg string) *corev1.Pod {
		return &corev1.Pod{Status: corev1.PodStatus{Conditions: []corev1.PodCondition{{Type: corev1.PodScheduled,
			Status: corev1.ConditionFalse, Reason: corev1.PodReasonUnschedulable, Message: msg}}}}
	}
	// The pod shares its node with its owner's others (sameNode).
	pinned := func(p *corev1.Pod) *corev1.Pod { p.Spec.Affinity = sameNode("alice"); return p }
	waiting := func(reason, msg string) *corev1.Pod {
		return &corev1.Pod{Status: corev1.PodStatus{ContainerStatuses: []corev1.ContainerStatus{{
			State:                corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: reason, Message: msg}},
			LastTerminationState: corev1.ContainerState{Terminated: &corev1.ContainerStateTerminated{ExitCode: 1, Reason: "Error"}}}}}}
	}
	for _, c := range []struct {
		pod    *corev1.Pod
		why    string
		failed bool
	}{
		{&corev1.Pod{}, "", false},
		{waiting("ContainerCreating", ""), "", false},
		{unschedulable("0/1 nodes are available: 1 Insufficient cpu."), "Waiting for room on a node: 0/1 nodes are available: 1 Insufficient cpu.", false},
		{pinned(unschedulable("0/2 nodes are available: 1 node(s) didn't match PersistentVolume's node affinity.")), "hand the thread back or fork it", false},
		{unschedulable("0/2 nodes are available: 1 node(s) didn't match PersistentVolume's node affinity."), "Its volume is on one node only", false},
		{waiting("ErrImagePull", "not found"), "Can't pull the sandbox image, retrying: not found", false},
		{waiting("ImagePullBackOff", `Back-off pulling image "x"`), `Can't pull the sandbox image: Back-off pulling image "x"`, true},
		{waiting("CreateContainerConfigError", `secret "t-1-token" not found`), `Can't configure the sandbox's container: secret "t-1-token" not found`, true},
		{waiting("CrashLoopBackOff", "back-off 10s"), "The runner keeps exiting before it connects (exit code 1, Error)", true},
		{waiting("Something", "new"), "Something: new", false},
	} {
		why, failed := podWaiting(c.pod)
		if !strings.Contains(why, c.why) || (c.why == "" && why != "") || failed != c.failed {
			t.Errorf("podWaiting = %q, %v; want %q, %v", why, failed, c.why, c.failed)
		}
	}
}

// A start with nothing in the way says which step it is at.
func TestPodStep(t *testing.T) {
	cond := func(t corev1.PodConditionType, s corev1.ConditionStatus) corev1.PodCondition {
		return corev1.PodCondition{Type: t, Status: s}
	}
	pod := func(running bool, conds ...corev1.PodCondition) *corev1.Pod {
		state := corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: "ContainerCreating"}}
		if running {
			state = corev1.ContainerState{Running: &corev1.ContainerStateRunning{}}
		}
		return &corev1.Pod{Spec: corev1.PodSpec{NodeName: "node-1"},
			Status: corev1.PodStatus{Conditions: conds, ContainerStatuses: []corev1.ContainerStatus{{State: state}}}}
	}
	scheduled := cond(corev1.PodScheduled, corev1.ConditionTrue)
	mounting := cond(corev1.PodReadyToStartContainers, corev1.ConditionFalse)
	ready := cond(corev1.PodReadyToStartContainers, corev1.ConditionTrue)
	events := func(reasons ...string) func() []corev1.Event {
		return func() []corev1.Event {
			var evs []corev1.Event
			for _, r := range reasons {
				evs = append(evs, corev1.Event{Reason: r})
			}
			return evs
		}
	}
	for _, c := range []struct {
		pod    *corev1.Pod
		events func() []corev1.Event
		want   string
	}{
		{&corev1.Pod{}, events(), "Waiting for a node and the environment's volumes"},
		{pod(false, cond(corev1.PodScheduled, corev1.ConditionFalse)), events(), "Waiting for a node"},
		{pod(false, scheduled, mounting), events("Scheduled"), "Mounting the environment's volumes on node node-1"},
		{pod(false, scheduled, ready), events("Scheduled", "Pulling"), "Pulling the image onto node node-1"},
		{pod(false, scheduled), events("Scheduled", "Pulling"), "Pulling the image onto node node-1"}, // no such condition before Kubernetes 1.29
		{pod(false, scheduled, ready), events("Pulling", "Pulled", "Created"), ""},
		{pod(false, scheduled, ready), events(), ""}, // no events to read: the step goes unnamed
		{pod(true, scheduled, ready), events("Pulled", "Started"), "The runner started and is connecting to Banda"},
	} {
		got := podStep(c.pod, c.events)
		if !strings.HasPrefix(got, c.want) || (c.want == "" && got != "") {
			t.Errorf("podStep = %q; want %q", got, c.want)
		}
	}
}
