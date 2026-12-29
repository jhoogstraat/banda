package main

import (
	"os"
	"slices"
	"testing"
)

func TestCosts(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("CLAUDE_CONFIG_DIR", "alice")
	var got []float64
	run := func(session string, resume, killed bool, totals ...float64) {
		c := newCosts(session, resume)
		for _, total := range totals {
			got = append(got, c.turn(total))
		}
		if !killed {
			c.save()
		}
	}
	check := func(what string, want ...float64) {
		t.Helper()
		if !slices.Equal(got, want) {
			t.Errorf("%s: turns cost %v, want %v", what, got, want)
		}
		got = nil
	}
	run("s", false, false, 1.0, 3.0)
	run("s", true, false, 4.0)
	check("a restart goes on", 1, 2, 1)
	run("s", true, true, 6.0)
	run("s", true, false, 9.0) // more than before the kill, so nothing in the total tells
	check("a killed claude forgets what it spent since it started", 2, 5)
	run("cleared", false, true, 0, 1)
	run("cleared", true, false, 1)
	check("/clear starts another session, here in a claude that is killed", 0, 1, 1)
	t.Setenv("CLAUDE_CONFIG_DIR", "key")
	run("s", false, false, 1.0)
	t.Setenv("CLAUDE_CONFIG_DIR", "alice")
	run("s", true, false, 10.0)
	check("another login has a session of its own, and back finds the first", 1, 1)
	os.RemoveAll(os.Getenv("HOME") + "/.banda")
	run("s", true, false, 50.0, 51.0)
	check("a session whose total isn't known", 0, 1)
}
