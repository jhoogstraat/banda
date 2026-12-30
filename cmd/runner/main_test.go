package main

import (
	"log"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestMain gives the tests a home of their own. The runner owns the home it
// runs in: a checkout deletes credentials and includes from the global git
// config and sets the name in it, which on a developer's machine is theirs.
var runnerTestHome string

func TestMain(m *testing.M) {
	home, err := os.MkdirTemp("", "runner-home")
	if err != nil {
		log.Fatal(err)
	}
	runnerTestHome = home
	// Each of these leads out of HOME.
	for _, name := range []string{"XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL", "CLAUDE_CONFIG_DIR", "BANDA_KEY_CLAUDE_DIR", "BANDA_ID_TOKEN_DIR"} {
		os.Unsetenv(name)
	}
	os.Setenv("HOME", home)
	// Git's housekeeping after each commit and fetch is two processes more.
	os.Setenv("GIT_CONFIG_COUNT", "1")
	os.Setenv("GIT_CONFIG_KEY_0", "maintenance.auto")
	os.Setenv("GIT_CONFIG_VALUE_0", "false")
	work, ids.dir = filepath.Join(home, "work"), "" // set from the environment before TestMain
	code := m.Run()
	if checkoutTemplateDir != "" {
		os.RemoveAll(checkoutTemplateDir)
	}
	os.RemoveAll(home)
	os.Exit(code)
}

func TestWaitForAPI(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	l.Close() // the API restarts
	back := make(chan net.Listener, 1)
	time.AfterFunc(25*time.Millisecond, func() {
		l, _ := net.Listen("tcp", addr)
		back <- l
	})
	waitForAPI(t.Context(), "http://"+addr)
	select {
	case l := <-back:
		l.Close()
	default:
		t.Error("it returned before the API was back")
	}
}
