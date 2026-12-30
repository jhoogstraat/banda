// Command fakekube is the cluster of `mise run e2e`: as much of the Kubernetes API as Banda, the specs and kubectl
// use, in one process. A pod is a process too, so it starts in milliseconds and costs nothing besides what it runs. On
// a Mac it is a native one in a Seatbelt sandbox of its own; on Linux it has namespaces of its own, all in one container
// of the fake sandbox image, and removing the container removes all.
//
// What Banda sees is what a cluster does: the runner has a home, a temporary folder and volumes that no other pod can
// touch, and on Linux is PID 1 as uid 1000 with a network of its own; Sandboxes make, suspend and expire pods and claims
// as agent-sandbox does; an exiting container restarts, with backoff; a deleted pod gets its grace period. What only a
// real cluster can show isn't here, so tests of it are tagged @kind: NetworkPolicies (kept, not enforced), limits,
// storage classes, scheduling beyond a node selector.
//
//	main.go         the objects and their API
//	pods.go         the controller and the kubelet: Sandboxes to pods to processes
//	node_linux.go   what a pod is on Linux
//	node_darwin.go  what a pod is on a Mac
//	exec.go         kubectl exec
package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"maps"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	jsonpatch "gopkg.in/evanphx/json-patch.v4"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/fields"
	"k8s.io/apimachinery/pkg/labels"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/uuid"
	"k8s.io/client-go/kubernetes/scheme"
	sbv1 "sigs.k8s.io/agent-sandbox/api/v1beta1"
)

type object = unstructured.Unstructured

// kinds are the resources there are, by group and version.
var kinds = map[schema.GroupVersion][]metav1.APIResource{
	{Version: "v1"}: {
		{Name: "pods", SingularName: "pod", Kind: "Pod", ShortNames: []string{"po"}},
		{Name: "secrets", SingularName: "secret", Kind: "Secret"},
		{Name: "persistentvolumeclaims", SingularName: "persistentvolumeclaim", Kind: "PersistentVolumeClaim", ShortNames: []string{"pvc"}},
		{Name: "services", SingularName: "service", Kind: "Service", ShortNames: []string{"svc"}},
		{Name: "events", SingularName: "event", Kind: "Event"},
	},
	{Group: "networking.k8s.io", Version: "v1"}: {{Name: "networkpolicies", SingularName: "networkpolicy", Kind: "NetworkPolicy"}},
	sbv1.GroupVersion: {{Name: "sandboxes", SingularName: "sandbox", Kind: "Sandbox"}},
}

// key names an object: pods/<namespace>/<name>.
type key struct{ resource, ns, name string }

// change is an object as it was after a change, for watches.
type change struct {
	version int
	key     key
	watch   metav1.WatchEvent
	object  *object
}

type cluster struct {
	mu      sync.Mutex
	changed *sync.Cond // on every change, and twice a second
	version int
	objects map[key]*object
	typed   map[key]typed // of objects, for control, which looks at all of them after every change
	changes []change      // the last ones
	running map[types.UID]*pod
	nextIP  int
}

func main() {
	if len(os.Args) > 1 {
		log.Fatal(command(os.Args[1:]))
	}
	c := &cluster{objects: map[key]*object{}, typed: map[key]typed{}, running: map[types.UID]*pod{}, nextIP: 2}
	c.changed = sync.NewCond(&c.mu)
	if err := setup(); err != nil {
		log.Fatal(err)
	}
	go c.control()
	go func() { // for what time alone changes: a shutdownTime, a watch's end
		for range time.Tick(500 * time.Millisecond) {
			c.changed.Broadcast()
		}
	}()
	log.Fatal(http.ListenAndServe(listen, c))
}

// put stores an object as changed, set if it is a new one. Callers hold mu, as for all below that say so.
func (c *cluster) put(k key, o *object) {
	event := "MODIFIED"
	if c.objects[k] == nil {
		event = "ADDED"
		o.SetUID(uuid.NewUUID())
		o.SetCreationTimestamp(metav1.Now())
		o.SetNamespace(k.ns)
	}
	c.objects[k] = o
	c.record(event, k, o)
}

// remove deletes an object, with mu held. What it owns goes in control.
func (c *cluster) remove(k key) {
	o := c.objects[k].DeepCopy()
	delete(c.objects, k)
	delete(c.typed, k)
	c.record("DELETED", k, o)
}

func (c *cluster) record(event string, k key, o *object) {
	c.version++
	o.SetResourceVersion(strconv.Itoa(c.version))
	o = o.DeepCopy() // o may change in place later
	c.changes = append(c.changes, change{c.version, k, metav1.WatchEvent{Type: event, Object: runtime.RawExtension{Object: o}}, o})
	if n := len(c.changes); n > 4000 {
		c.changes = slices.Clone(c.changes[n-2000:])
	}
	c.changed.Broadcast()
}

// request is what a path and its query name.
type request struct {
	gv   schema.GroupVersion
	kind metav1.APIResource
	key
	sub string
}

func parse(path string) (r request, ok bool) {
	f := strings.Split(strings.Trim(path, "/"), "/")
	switch {
	case len(f) > 2 && f[0] == "api":
		r.gv, f = schema.GroupVersion{Version: f[1]}, f[2:]
	case len(f) > 3 && f[0] == "apis":
		r.gv, f = schema.GroupVersion{Group: f[1], Version: f[2]}, f[3:]
	default:
		return r, false
	}
	if len(f) > 2 && f[0] == "namespaces" {
		r.ns, f = f[1], f[2:]
	}
	f = append(f, "", "")
	r.resource, r.name, r.sub = f[0], f[1], f[2]
	i := slices.IndexFunc(kinds[r.gv], func(k metav1.APIResource) bool { return k.Name == r.resource })
	if i < 0 {
		return r, false
	}
	r.kind = kinds[r.gv][i]
	return r, true
}

func (c *cluster) ServeHTTP(w http.ResponseWriter, h *http.Request) {
	r, ok := parse(h.URL.Path)
	switch {
	case !ok:
		discovery(w, h)
	case r.sub == "exec":
		c.exec(w, h, r)
	case r.sub == "log":
		http.ServeFile(w, h, logFile(r.name))
	case h.Method == http.MethodGet && r.name == "":
		c.list(w, h, r)
	default:
		o, err := c.one(h, r)
		answer(w, o, err)
	}
}

// answer writes an object, or a Status for an error.
func answer(w http.ResponseWriter, v any, err error) {
	code := http.StatusOK
	if err != nil {
		s := apierrors.APIStatus(apierrors.NewInternalError(err))
		if e, ok := err.(apierrors.APIStatus); ok {
			s = e
		}
		status := s.Status()
		status.TypeMeta = metav1.TypeMeta{Kind: "Status", APIVersion: "v1"}
		v, code = status, int(status.Code)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

// one answers a request for one object.
func (c *cluster) one(h *http.Request, r request) (*object, error) {
	body, err := io.ReadAll(h.Body)
	if err != nil {
		return nil, err
	}
	resource := schema.GroupResource{Group: r.gv.Group, Resource: r.resource}
	c.mu.Lock()
	defer c.mu.Unlock()
	old := c.objects[r.key]
	apply := h.Header.Get("Content-Type") == string(types.ApplyPatchType)
	if old == nil && h.Method != http.MethodPost && !apply {
		return nil, apierrors.NewNotFound(resource, r.name)
	}
	switch h.Method {
	case http.MethodGet:
		return old.DeepCopy(), nil
	case http.MethodPost:
		o, err := decode(body)
		if err != nil {
			return nil, apierrors.NewBadRequest(err.Error())
		}
		r.name = o.GetName()
		if c.objects[r.key] != nil {
			return nil, apierrors.NewAlreadyExists(resource, r.name)
		}
		return c.save(r, o)
	case http.MethodPatch:
		doc := []byte("{}")
		if old != nil {
			if doc, err = old.MarshalJSON(); err != nil {
				return nil, err
			}
		}
		if h.Header.Get("Content-Type") == string(types.JSONPatchType) {
			var p jsonpatch.Patch
			if p, err = jsonpatch.DecodePatch(body); err == nil {
				doc, err = p.Apply(doc)
			}
		} else { // the others are used here only where they come to the same
			doc, err = jsonpatch.MergePatch(doc, body)
		}
		o := &object{}
		if err == nil {
			err = o.UnmarshalJSON(doc)
		}
		if err != nil {
			return nil, apierrors.NewInvalid(schema.GroupKind{Group: r.gv.Group, Kind: r.kind.Kind}, r.name+": "+err.Error(), nil)
		}
		return c.save(r, o)
	case http.MethodDelete:
		var opts metav1.DeleteOptions
		if len(body) > 0 {
			if o, err := decode(body); err == nil {
				runtime.DefaultUnstructuredConverter.FromUnstructured(o.Object, &opts)
			}
		}
		if p := opts.Preconditions; p != nil && p.UID != nil && *p.UID != old.GetUID() {
			return nil, apierrors.NewConflict(resource, r.name, fmt.Errorf("the UID in the precondition is not the object's"))
		}
		c.delete(r.key)
		return old.DeepCopy(), nil
	}
	return nil, apierrors.NewMethodNotSupported(resource, h.Method)
}

// decode reads an object as clients send it: JSON, or protobuf.
func decode(body []byte) (*object, error) {
	o := &object{}
	if err := o.UnmarshalJSON(body); err == nil {
		return o, nil
	}
	v, _, err := scheme.Codecs.UniversalDeserializer().Decode(body, nil, nil)
	if err != nil {
		return nil, err
	}
	o.Object, err = runtime.DefaultUnstructuredConverter.ToUnstructured(v)
	return o, err
}

// save stores what a client wrote, with the defaults the API server would add.
func (c *cluster) save(r request, o *object) (*object, error) {
	o.SetAPIVersion(r.gv.String())
	o.SetKind(r.kind.Kind)
	def := func(value any, path ...string) {
		if _, ok, _ := unstructured.NestedFieldNoCopy(o.Object, path...); !ok {
			unstructured.SetNestedField(o.Object, value, path...)
		}
	}
	switch r.resource {
	case "secrets":
		strs, _, _ := unstructured.NestedStringMap(o.Object, "stringData")
		for k, v := range strs {
			b, _ := json.Marshal([]byte(v)) // as base64
			unstructured.SetNestedField(o.Object, strings.Trim(string(b), `"`), "data", k)
		}
		delete(o.Object, "stringData")
	case "sandboxes":
		def("Running", "spec", "operatingMode")
		def("Retain", "spec", "shutdownPolicy")
	case "persistentvolumeclaims":
		def("Bound", "status", "phase")
	case "pods":
		def("Pending", "status", "phase")
	}
	c.put(r.key, o)
	return o.DeepCopy(), nil
}

// list answers a list, or watches from its resourceVersion.
func (c *cluster) list(w http.ResponseWriter, h *http.Request, r request) {
	q := h.URL.Query()
	ls, err := labels.Parse(q.Get("labelSelector"))
	if err != nil {
		answer(w, nil, apierrors.NewBadRequest(err.Error()))
		return
	}
	fs, err := fields.ParseSelector(q.Get("fieldSelector"))
	if err != nil {
		answer(w, nil, apierrors.NewBadRequest(err.Error()))
		return
	}
	match := func(k key, o *object) bool {
		involved, _, _ := unstructured.NestedString(o.Object, "involvedObject", "uid")
		return k.resource == r.resource && (r.ns == "" || k.ns == r.ns) && ls.Matches(labels.Set(o.GetLabels())) &&
			fs.Matches(fields.Set{"metadata.name": k.name, "metadata.namespace": k.ns, "involvedObject.uid": involved})
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if q.Get("watch") != "true" && q.Get("watch") != "1" {
		list := unstructured.UnstructuredList{Object: map[string]any{"apiVersion": r.gv.String(), "kind": r.kind.Kind + "List"}, Items: []object{}}
		list.SetResourceVersion(strconv.Itoa(c.version))
		for _, k := range slices.SortedFunc(maps.Keys(c.objects), func(a, b key) int { return cmp.Or(cmp.Compare(a.ns, b.ns), cmp.Compare(a.name, b.name)) }) {
			if o := c.objects[k]; match(k, o) {
				list.Items = append(list.Items, *o.DeepCopy())
			}
		}
		b, err := list.MarshalJSON()
		answer(w, json.RawMessage(b), err)
		return
	}
	from, _ := strconv.Atoi(q.Get("resourceVersion"))
	out := json.NewEncoder(w)
	w.Header().Set("Content-Type", "application/json")
	if q.Get("sendInitialEvents") == "true" { // what there is, then a bookmark that says that was all
		from = c.version
		for k, o := range c.objects {
			if match(k, o) {
				out.Encode(metav1.WatchEvent{Type: "ADDED", Object: runtime.RawExtension{Object: o.DeepCopy()}})
			}
		}
		end := &object{Object: map[string]any{"apiVersion": r.gv.String(), "kind": r.kind.Kind}}
		end.SetResourceVersion(strconv.Itoa(from))
		end.SetAnnotations(map[string]string{metav1.InitialEventsAnnotationKey: "true"})
		out.Encode(metav1.WatchEvent{Type: "BOOKMARK", Object: runtime.RawExtension{Object: end}})
	} else if len(c.changes) > 0 && from < c.changes[0].version-1 {
		answer(w, nil, apierrors.NewResourceExpired("too old resource version"))
		return
	}
	end := time.Now().Add(5 * time.Minute)
	if s, _ := strconv.Atoi(q.Get("timeoutSeconds")); s > 0 {
		end = time.Now().Add(time.Duration(s) * time.Second)
	}
	for ; h.Context().Err() == nil && time.Now().Before(end); c.changed.Wait() {
		i, _ := slices.BinarySearchFunc(c.changes, from+1, func(ch change, v int) int { return ch.version - v })
		news := slices.Clone(c.changes[i:])
		from = c.version
		c.mu.Unlock()
		for _, ch := range news {
			if match(ch.key, ch.object) {
				out.Encode(ch.watch)
			}
		}
		http.NewResponseController(w).Flush()
		c.mu.Lock()
	}
}

// discovery is what kubectl asks to map "pvc" to a path.
func discovery(w http.ResponseWriter, h *http.Request) {
	switch p := strings.Trim(h.URL.Path, "/"); p {
	case "readyz":
		fmt.Fprint(w, "ok")
	case "version":
		answer(w, map[string]string{"major": "1", "minor": "37", "gitVersion": "v1.37.0-fakekube"}, nil)
	case "api":
		answer(w, metav1.APIVersions{TypeMeta: metav1.TypeMeta{Kind: "APIVersions"}, Versions: []string{"v1"}}, nil)
	case "apis":
		list := metav1.APIGroupList{TypeMeta: metav1.TypeMeta{Kind: "APIGroupList", APIVersion: "v1"}}
		for gv := range kinds {
			if gv.Group != "" {
				v := metav1.GroupVersionForDiscovery{GroupVersion: gv.String(), Version: gv.Version}
				list.Groups = append(list.Groups, metav1.APIGroup{Name: gv.Group, Versions: []metav1.GroupVersionForDiscovery{v}, PreferredVersion: v})
			}
		}
		answer(w, list, nil)
	default:
		gv, err := schema.ParseGroupVersion(strings.TrimPrefix(strings.TrimPrefix(p, "apis/"), "api/"))
		if err != nil || kinds[gv] == nil {
			answer(w, nil, apierrors.NewNotFound(schema.GroupResource{}, p))
			return
		}
		list := metav1.APIResourceList{TypeMeta: metav1.TypeMeta{Kind: "APIResourceList", APIVersion: "v1"}, GroupVersion: gv.String()}
		for _, k := range kinds[gv] {
			k.Namespaced, k.Verbs = true, metav1.Verbs{"create", "delete", "get", "list", "patch", "watch"}
			list.APIResources = append(list.APIResources, k)
		}
		answer(w, list, nil)
	}
}

// to reads an object as its Go type; what the API took converts.
func to[T any](o *object) *T {
	v := new(T)
	if err := runtime.DefaultUnstructuredConverter.FromUnstructured(o.Object, v); err != nil {
		log.Printf("%s %s: %v", o.GetKind(), o.GetName(), err)
	}
	return v
}

// typed is an object as its Go type, which nobody changes, in one version.
type typed struct {
	version string
	value   any
}

// as is the object k names as its Go type, with mu held.
func as[T any](c *cluster, k key) *T {
	o := c.objects[k]
	if t := c.typed[k]; t.version != o.GetResourceVersion() {
		c.typed[k] = typed{o.GetResourceVersion(), to[T](o)}
	}
	return c.typed[k].value.(*T)
}

// setStatus replaces a pod's status, with mu held.
func (c *cluster) setStatus(k key, s corev1.PodStatus) {
	m, err := runtime.DefaultUnstructuredConverter.ToUnstructured(&s)
	if o := c.objects[k]; err == nil && o != nil {
		o.Object["status"] = m
		c.put(k, o)
	}
}
