package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
)

// On Linux all of this runs in one container of the fake sandbox image, and a pod is a process in namespaces of its own
// there, with the image's files as its root and a network link: what it can't see it can't touch, and what it starts
// ends with it.

const entrypoint = "/usr/local/bin/runner" // the image's

func (p *pod) addr() string { return fmt.Sprintf("10.77.%d.%d", p.ip>>8, p.ip&255) }

// folderIn is the folder in a volume that a mount at that path shows.
func folderIn(volume, _ string) string { return volume }

// command is what else this program is: a pod's first process.
func command(args []string) error { return podInit(args[0]) }

// path is what a value in the pod's spec, which may name a path in the container, is there.
func (p *pod) path(value string) string { return value }

// container is what podInit makes of itself.
type container struct {
	Name, Addr string
	Root       string      // a folder for its root filesystem
	Mounts     [][2]string // from, to
	Command    []string
}

// launch starts the pod's process: this program in new namespaces, which becomes the container's command (podInit).
func (p *pod) launch(root string, command, env []string, out *os.File) (*exec.Cmd, error) {
	spec, err := json.Marshal(container{Name: p.name, Addr: p.addr(), Root: root, Mounts: p.mounts, Command: command})
	if err != nil {
		return nil, err
	}
	ready, network, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer ready.Close()
	defer network.Close()
	begun, begins, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer begun.Close()
	defer begins.Close()
	p.env = env
	cmd := exec.Command("/proc/self/exe", string(spec))
	cmd.Env, cmd.Stdout, cmd.Stderr, cmd.ExtraFiles = env, out, out, []*os.File{ready, begins}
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
	network.Close()
	begins.Close()
	io.ReadAll(begun) // until podInit has become the command, or failed: before, kubectl exec would not find the volumes
	return cmd, nil
}

// enter is a command in the pod's namespaces, as its container's user.
func (p *pod) enter(command []string) *exec.Cmd {
	return exec.Command("nsenter", append([]string{"-t", strconv.Itoa(p.pid), "-m", "-n", "-p", "-u", "-i", "-S", "1000", "-G", "1000", "--wdns=/home/banda", "--"}, command...)...)
}

// reap ends what the pod's process left behind. The kernel does, with its PID namespace.
func (p *pod) reap() {}

// unmount takes the pod's volumes apart. They go with its mount namespace.
func (p *pod) unmount() {}

// podInit is the pod's first process: it sets up the namespaces it was started in and becomes the container's
// command, which so is PID 1.
func podInit(spec string) error {
	var ct container
	if err := json.Unmarshal([]byte(spec), &ct); err != nil {
		return err
	}
	syscall.CloseOnExec(4) // begins, see launch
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
	if err := errors.Join(os.MkdirAll(node+"/volumes", 0o755), os.MkdirAll(node+"/memory", 0o755), syscall.Mount("tmpfs", node+"/memory", "tmpfs", 0, ""),
		os.MkdirAll(logs, 0o755), os.WriteFile("/proc/sys/net/ipv4/ip_forward", []byte("1"), 0o644)); err != nil {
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
