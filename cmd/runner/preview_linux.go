package main

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func listeners() (out []listener) {
	inodes := map[string]uint32{} // socket inode -> port
	for _, f := range []string{"/proc/net/tcp", "/proc/net/tcp6"} {
		b, _ := os.ReadFile(f)
		for port, inode := range parseListen(string(b)) {
			inodes[inode] = port
		}
	}
	args := processes(inodes)
	for inode, port := range inodes {
		out = append(out, listener{port, args[inode]})
	}
	return out
}

// parseListen reads /proc/net/tcp{,6}: the listening sockets (state 0A) with
// a port above 1023, as port by socket inode.
func parseListen(table string) map[uint32]string {
	out := map[uint32]string{}
	for _, line := range strings.Split(table, "\n")[1:] {
		f := strings.Fields(line)
		if len(f) < 10 || f[3] != "0A" {
			continue
		}
		_, hex, _ := strings.Cut(f[1], ":")
		port, err := strconv.ParseUint(hex, 16, 16)
		if err == nil && port > 1023 {
			out[uint32(port)] = f[9]
		}
	}
	return out
}

// processes has the command line of the process holding each socket inode, where it can see it
// (the same user's processes).
func processes(inodes map[string]uint32) map[string][]string {
	out := map[string][]string{}
	fds, _ := filepath.Glob("/proc/[0-9]*/fd/*")
	for _, fd := range fds {
		link, err := os.Readlink(fd)
		inode, ok := strings.CutPrefix(link, "socket:[")
		if err != nil || !ok {
			continue
		}
		inode = strings.TrimSuffix(inode, "]")
		if _, ok := inodes[inode]; !ok || out[inode] != nil {
			continue
		}
		cmdline, _ := os.ReadFile(filepath.Join(fd, "../../cmdline"))
		out[inode] = strings.Split(strings.TrimRight(string(cmdline), "\x00"), "\x00")
	}
	return out
}
