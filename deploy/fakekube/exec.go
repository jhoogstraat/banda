//go:build linux

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"strconv"
	"sync"
	"syscall"
	"time"

	"golang.org/x/net/websocket"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/util/remotecommand"
)

// exec runs a command in a pod, as its container's user and with its environment. Each message on the WebSocket
// begins with the number of the stream it is for.
func (c *cluster) exec(w http.ResponseWriter, h *http.Request, r request) {
	c.mu.Lock()
	var pid int
	var env []string
	if o := c.objects[key{"pods", r.ns, r.name}]; o != nil && c.running[o.GetUID()] != nil {
		p := c.running[o.GetUID()]
		pid, env = p.pid, p.env
	}
	c.mu.Unlock()
	if pid == 0 {
		answer(w, nil, apierrors.NewBadRequest(fmt.Sprintf("pod %s has no running container", r.name)))
		return
	}
	websocket.Server{
		Handshake: func(cfg *websocket.Config, _ *http.Request) error {
			cfg.Protocol = []string{remotecommand.StreamProtocolV5Name}
			return nil
		},
		Handler: func(ws *websocket.Conn) {
			defer ws.Close()
			q := h.URL.Query()
			cmd := exec.Command("nsenter", append([]string{"-t", strconv.Itoa(pid), "-m", "-n", "-p", "-u", "-i", "-S", "1000", "-G", "1000",
				"--wdns=/home/banda", "--"}, q["command"]...)...)
			var mu sync.Mutex
			out := func(id byte) stream { return stream{ws, &mu, id} }
			cmd.Env, cmd.Stdout, cmd.Stderr = env, out(remotecommand.StreamStdOut), out(remotecommand.StreamStdErr)
			cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
			cmd.WaitDelay = time.Second // for output a background process of the command keeps open
			stdin, err := cmd.StdinPipe()
			if err == nil {
				err = cmd.Start()
			}
			if err == nil {
				go func() {
					if q.Get("stdin") != "true" {
						stdin.Close()
					}
					for {
						var m []byte
						if websocket.Message.Receive(ws, &m) != nil { // the client is gone, or has its answer
							syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
							return
						}
						if len(m) == 2 && m[0] == remotecommand.StreamClose {
							stdin.Close()
						} else if len(m) > 1 && m[0] == remotecommand.StreamStdIn {
							stdin.Write(m[1:])
						}
					}
				}()
				err = cmd.Wait()
			}
			status := metav1.Status{Status: metav1.StatusSuccess}
			if s := cmd.ProcessState; s != nil && s.Exited() && !s.Success() {
				status = metav1.Status{Status: metav1.StatusFailure, Reason: remotecommand.NonZeroExitCodeReason, Message: err.Error(),
					Details: &metav1.StatusDetails{Causes: []metav1.StatusCause{{Type: remotecommand.ExitCodeCauseType, Message: strconv.Itoa(s.ExitCode())}}}}
			} else if s == nil || !s.Success() {
				status = metav1.Status{Status: metav1.StatusFailure, Message: fmt.Sprint(err)}
			}
			b, _ := json.Marshal(status)
			out(remotecommand.StreamErr).Write(b)
		},
	}.ServeHTTP(w, h)
}

// stream writes to one stream of the WebSocket.
type stream struct {
	ws *websocket.Conn
	mu *sync.Mutex
	id byte
}

func (s stream) Write(b []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(b), websocket.Message.Send(s.ws, append([]byte{s.id}, b...))
}
