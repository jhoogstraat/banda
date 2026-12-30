package main

/*
#include <libproc.h>
#include <stdlib.h>

// Of libsystem_sandbox: 0 if the process may do that, 1 if its sandbox denies it. Not in a public header, but what
// WebKit and Chromium ask as well.
extern int sandbox_check(pid_t pid, const char *operation, int filter, ...);
static int denied(pid_t pid, const char *path) {
	return sandbox_check(pid, "file-read-data", 1 | 0x40000000, path); // SANDBOX_FILTER_PATH | SANDBOX_CHECK_NO_REPORT
}
*/
import "C"

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"os/user"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

// On a Mac a pod is a native process in a Seatbelt sandbox, which everything it starts is in too and can't leave: the
// pod's boundary, and how reap finds what is the pod's. A Mac has no mount and network namespaces, so
//
//   - a volume is a folder whose path ends in the path it is mounted at, and the variables of the pod's spec that name
//     such a path (HOME, CLAUDE_CONFIG_DIR, …) name the folder. An absolute path in a command isn't translated: tests go
//     by the variables;
//   - pods share the Mac's ports: a server in one listens on a port nobody else has (freePort in web/e2e/ports.ts);
//   - an emptyDir in memory is on the disk.
//
// The image is the folder FAKEKUBE_FILES: bin, which comes first in the pods' PATH, and what else deploy/dev.sh puts
// there.

const entrypoint = "runner"

func (p *pod) addr() string { return "127.0.0.1" }

// folderIn is the folder in a volume that a mount at that path shows.
func folderIn(volume, at string) string { return volume + at }

// path is what a value in the pod's spec, which may name a path in the container, is there.
func (p *pod) path(value string) string {
	for _, m := range slices.Backward(p.mounts) { // the innermost first
		if value == m[1] || strings.HasPrefix(value, m[1]+"/") {
			return m[0] + value[len(m[1]):]
		}
	}
	return value
}

// inside calls do with the folder of each volume mounted in another's, and the path it has there.
func (p *pod) inside(do func(folder, at string) error) error {
	for i, m := range p.mounts {
		outer := pod{mounts: p.mounts[:i]}
		if at := outer.path(m[1]); at != m[1] {
			if err := do(m[0], at); err != nil {
				return err
			}
		}
	}
	return nil
}

// launch starts the pod's process.
func (p *pod) launch(root string, command, env []string, out *os.File) (*exec.Cmd, error) {
	home, tmp := p.path("/home/banda"), root+"/tmp"
	if home == "/home/banda" { // it has no volume there
		home = root + home
	}
	p.home = home
	if err := errors.Join(os.MkdirAll(home, 0o755), os.MkdirAll(tmp, 0o755)); err != nil {
		return nil, err
	}
	if err := p.inside(func(folder, at string) error {
		if err := os.Remove(at); err != nil && !os.IsNotExist(err) {
			return err
		}
		return os.Symlink(folder, at)
	}); err != nil {
		return nil, err
	}
	env = append([]string{"HOME=" + home, "TMPDIR=" + tmp}, env...)
	cmd := exec.Command(seatbelt, append([]string{"-p", p.profile(false)}, command...)...)
	cmd.Dir, cmd.Env, cmd.Stdout, cmd.Stderr = home, env, out, out
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	p.env = env
	return cmd, cmd.Start()
}

// enter is a command in the pod's sandbox. FAKEKUBE_PID is the pod's process, which on Linux is PID 1.
func (p *pod) enter(command []string) *exec.Cmd {
	cmd := exec.Command(seatbelt, append([]string{"-p", p.profile(true)}, command...)...)
	cmd.Dir, cmd.Env = p.home, []string{setting + "PID=" + strconv.Itoa(p.pid)}
	return cmd
}

const seatbelt = "/usr/bin/sandbox-exec"

// profile is the pod's sandbox, where the last rule that matches holds. It reads the system and the image, writes to its
// own folders only, and never sees the home or the keychain of who runs this. That goes for a real claude above all: a
// pod runs none but the image's. Nor does it see or signal processes outside, but for kubectl exec, whose commands are
// beside the pod's process, not under it.
func (p *pod) profile(exec bool) string {
	var b strings.Builder
	rule := func(format string, args ...any) { fmt.Fprintf(&b, format+"\n", args...) }
	rule("(version 1)(allow default)")
	rule(`(deny file-write*)(allow file-write* (subpath "/dev"))`)
	rule("(deny file-read-data (subpath %q) (subpath %q))", realHome, world)
	own := []string{p.dir(), p.memory()}
	for _, m := range p.mounts {
		own = append(own, m[0])
	}
	rule("(allow file-read-data (subpath %q))", files)
	for _, dir := range own {
		rule("(allow file-read-data file-write* (subpath %q))", dir)
	}
	rule(`(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))`)
	rule(`(deny process-exec* (regex #"/claude$"))(allow process-exec* (literal %q))`, files+"/bin/claude")
	// A login shell keeps the image's PATH, where /etc/profile puts the Mac's first, and its prompt.
	rule(`(deny process-exec* (literal "/usr/libexec/path_helper"))(deny file-read-data (literal "/private/etc/bashrc"))`)
	if !exec {
		rule("(deny process-info*)(allow process-info-listpids)(allow process-info* (target same-sandbox))")
		rule("(deny signal)(allow signal (target same-sandbox))")
	}
	return b.String()
}

var (
	files    = os.Getenv(setting + "FILES") // the image's
	world    = filepath.Dir(node)           // all of the run's, which no pod reads but for its own
	realHome = func() string {
		u, err := user.Current()
		if err != nil {
			panic(err) // no sandbox without it
		}
		return u.HomeDir
	}()
)

// reap ends what the pod's process left behind.
func (p *pod) reap() { reap(p.dir()) }

// reap ends the processes in sandboxes that may read dir, a pod's folder, or for all of the run's pods the image. That
// they are in one at all shows in that they may not read the world's folder: what isn't in a sandbox may read both, and
// other programs' sandboxes neither or both.
func reap(dir string) {
	for range 100 {
		left := false
		for _, pid := range processes() {
			if denied(pid, world) && !denied(pid, dir) {
				left = true
				syscall.Kill(pid, syscall.SIGKILL)
			}
		}
		if !left {
			return
		}
		time.Sleep(time.Millisecond) // until they are gone, and what they started meanwhile
	}
}

func denied(pid int, path string) bool {
	s := C.CString(path)
	defer C.free(unsafe.Pointer(s))
	return C.denied(C.pid_t(pid), s) == 1
}

// processes are the user's.
func processes() []int {
	pids := make([]C.pid_t, 8192)
	n := C.proc_listpids(C.PROC_UID_ONLY, C.uint32_t(os.Getuid()), unsafe.Pointer(&pids[0]), C.int(len(pids)*C.sizeof_pid_t))
	var out []int
	for _, pid := range pids[:int(n)/C.sizeof_pid_t] {
		if pid > 0 && int(pid) != os.Getpid() {
			out = append(out, int(pid))
		}
	}
	return out
}

// unmount takes the pod's volumes apart: where one was in another's folder, that has an empty folder, as after a mount.
func (p *pod) unmount() {
	p.inside(func(_, at string) error {
		if info, err := os.Lstat(at); err == nil && info.Mode()&os.ModeSymlink != 0 {
			os.Remove(at)
			os.Mkdir(at, 0o755)
		}
		return nil
	})
}

// command is what else this program is: "reap" ends the pods of a run whose fakekube is gone.
func command(args []string) error {
	if args[0] != "reap" {
		return fmt.Errorf("unknown command %s", args[0])
	}
	reap(files)
	os.Exit(0)
	return nil
}

func setup() error {
	end := make(chan os.Signal, 1)
	signal.Notify(end, syscall.SIGTERM, syscall.SIGINT)
	go func() { // the pods end with it
		<-end
		reap(files)
		os.Exit(0)
	}()
	return errors.Join(os.MkdirAll(node+"/volumes", 0o755), os.MkdirAll(node+"/memory", 0o755), os.MkdirAll(logs, 0o755))
}
