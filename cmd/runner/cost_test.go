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
	run := func(resume, killed bool, results ...any) {
		c := newCosts("s", resume)
		for i := 0; i < len(results); i += 2 {
			got = append(got, c.turn(results[i].(string), results[i+1].(float64)))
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
	run(false, false, "s", 1.0, "s", 3.0)
	run(true, false, "s", 4.0)
	check("a restart goes on", 1, 2, 1)
	run(true, true, "s", 6.0)
	run(true, false, "s", 9.0) // more than before the kill, so nothing in the total tells
	check("a killed claude forgets what it spent since it started", 2, 5)
	run(true, false, "cleared", 0.0, "cleared", 1.0)
	run(true, false, "s", 11.0)
	check("/clear starts another session, a restart resumes the first", 0, 1, 2)
	t.Setenv("CLAUDE_CONFIG_DIR", "key")
	run(false, false, "s", 1.0)
	t.Setenv("CLAUDE_CONFIG_DIR", "alice")
	run(true, false, "s", 12.0)
	check("another login has a session of its own, and back finds the first", 1, 1)
	os.RemoveAll(os.Getenv("HOME") + "/.banda")
	run(true, false, "s", 50.0, "s", 51.0)
	check("a session whose total isn't known", 0, 1)
}
