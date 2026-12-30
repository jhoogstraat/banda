package main

/*
#include <arpa/inet.h>
#include <libproc.h>

// listens is the port above 1023 that the process's file descriptor listens on, 0 if it doesn't.
static int listens(int pid, int fd) {
	struct socket_fdinfo s;
	if (proc_pidfdinfo(pid, fd, PROC_PIDFDSOCKETINFO, &s, sizeof s) < (int)sizeof s) return 0;
	if (s.psi.soi_kind != SOCKINFO_TCP || s.psi.soi_proto.pri_tcp.tcpsi_state != TSI_S_LISTEN) return 0;
	int port = ntohs(s.psi.soi_proto.pri_tcp.tcpsi_ini.insi_lport);
	return port > 1023 ? port : 0;
}
*/
import "C"

import (
	"bytes"
	"encoding/binary"
	"os"
	"unsafe"

	"golang.org/x/sys/unix"
)

// A Mac runs the runner in the end-to-end tests only (deploy/fakekube), in a sandbox where it can ask about no process
// but its own, so those are the environment's.

func listeners() (out []listener) {
	pids := make([]C.int, 8192)
	n := C.proc_listpids(C.PROC_UID_ONLY, C.uint32_t(os.Getuid()), unsafe.Pointer(&pids[0]), C.int(len(pids)*C.sizeof_int))
	fds := make([]C.struct_proc_fdinfo, 1024)
	for _, pid := range pids[:max(int(n), 0)/C.sizeof_int] {
		n := C.proc_pidinfo(pid, C.PROC_PIDLISTFDS, 0, unsafe.Pointer(&fds[0]), C.int(len(fds)*C.sizeof_struct_proc_fdinfo))
		for _, fd := range fds[:max(int(n), 0)/C.sizeof_struct_proc_fdinfo] {
			if fd.proc_fdtype != C.PROX_FDTYPE_SOCKET {
				continue
			}
			if port := C.listens(pid, fd.proc_fd); port != 0 {
				out = append(out, listener{uint32(port), commandLine(int(pid))})
			}
		}
	}
	return out
}

// commandLine reads kern.procargs2: argc, the program's path, padding, then the arguments.
func commandLine(pid int) []string {
	b, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil || len(b) < 4 {
		return nil
	}
	argc := int(binary.LittleEndian.Uint32(b))
	_, rest, _ := bytes.Cut(b[4:], []byte{0})
	var args []string
	for _, a := range bytes.Split(bytes.TrimLeft(rest, "\x00"), []byte{0}) {
		if len(args) == argc {
			break
		}
		args = append(args, string(a))
	}
	return args
}
