package main

import (
	"cmp"
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// direct ignores the HTTP_PROXY a user may have set for their tools, as newAPI does.
var direct = &http.Transport{}

// dialPort connects a port in the pod to the API, which asked for it, over an
// HTTP connection of its own that becomes the tunnel.
func dialPort(open *bandav1.TunnelOpen) {
	q := url.Values{"thread": {threadID}, "id": {open.Id}}
	app, err := net.DialTimeout("tcp", net.JoinHostPort("localhost", strconv.Itoa(int(open.Port))), 5*time.Second)
	if err != nil {
		q.Set("error", fmt.Sprintf("nothing answers on port %d", open.Port))
	} else {
		defer app.Close()
	}
	req, err := http.NewRequest("GET", os.Getenv("BANDA_API_URL")+"/runner/tunnel?"+q.Encode(), nil)
	if err != nil {
		log.Print("preview: ", err)
		return
	}
	req.Header = http.Header{"Authorization": {"Bearer " + os.Getenv("BANDA_RUNNER_TOKEN")}, "Connection": {"Upgrade"}, "Upgrade": {"tunnel"}}
	res, err := direct.RoundTrip(req)
	if err != nil {
		log.Print("preview: ", err)
		return
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusSwitchingProtocols {
		return // the API has the error, or stopped waiting
	}
	api := res.Body.(io.ReadWriteCloser)
	go func() {
		io.Copy(app, api)
		app.Close()
	}()
	io.Copy(api, app)
}

// reportPorts sends the listening ports at start and whenever they change.
// ponytail: polls /proc every 2 s; inotify can't watch it, netlink sock_diag could.
func (r *runner) reportPorts(ctx context.Context) {
	var last []*bandav1.PreviewPort
	for first := true; ; first = false {
		ports := listening()
		if first || !slices.EqualFunc(ports, last, func(a, b *bandav1.PreviewPort) bool { return a.Port == b.Port && a.Process == b.Process }) {
			if r.send(message(&bandav1.PreviewPorts{Ports: ports})) != nil {
				return
			}
			last = ports
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

// listener is a TCP port above 1023 that something in the pod listens on, and the command line of the process that owns
// the socket, where the runner can see it. listeners (preview_linux.go, preview_darwin.go) has one per socket.
type listener struct {
	port uint32
	args []string
}

// listening returns the ports something in the pod listens on, sorted, with the process that owns each.
func listening() []*bandav1.PreviewPort {
	byPort := map[uint32]string{} // a port can listen on IPv4 and IPv6
	for _, l := range listeners() {
		byPort[l.port] = cmp.Or(byPort[l.port], processName(l.args))
	}
	var out []*bandav1.PreviewPort
	for port, name := range byPort {
		out = append(out, &bandav1.PreviewPort{Port: port, Process: name})
	}
	slices.SortFunc(out, func(a, b *bandav1.PreviewPort) int { return int(a.Port) - int(b.Port) })
	return out
}

// processName is the telling part of a command line: the script an
// interpreter runs ("vite", "next", "http.server"), else the program.
func processName(args []string) string {
	base := func(s string) string { return strings.TrimSuffix(filepath.Base(s), filepath.Ext(s)) }
	if len(args) == 0 || args[0] == "" {
		return ""
	}
	prog := filepath.Base(args[0])
	switch strings.ToLower(strings.TrimRight(prog, "0123456789.")) { // a Mac's is called Python
	case "node", "bun", "deno", "python", "ruby", "php", "java":
		for i := 1; i < len(args); i++ {
			switch a := args[i]; {
			case a == "-m" && i+1 < len(args):
				return args[i+1]
			case a == "run" || strings.HasPrefix(a, "-"): // deno run, bun run, flags
			default:
				return base(a)
			}
		}
	}
	return prog
}
