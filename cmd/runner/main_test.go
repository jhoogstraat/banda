package main

import (
	"log"
	"os"
	"path/filepath"
	"testing"
)

// TestMain gives the tests a home of their own. The runner owns the home it
// runs in: a checkout deletes credentials and includes from the global git
// config and sets the name in it, which on a developer's machine is theirs.
func TestMain(m *testing.M) {
	home, err := os.MkdirTemp("", "runner-home")
	if err != nil {
		log.Fatal(err)
	}
	// Each of these leads out of HOME.
	for _, name := range []string{"XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL", "CLAUDE_CONFIG_DIR", "BANDA_KEY_CLAUDE_DIR", "BANDA_ID_TOKEN_DIR"} {
		os.Unsetenv(name)
	}
	os.Setenv("HOME", home)
	work, ids.dir = filepath.Join(home, "work"), "" // set from the environment before TestMain
	code := m.Run()
	os.RemoveAll(home)
	os.Exit(code)
}
