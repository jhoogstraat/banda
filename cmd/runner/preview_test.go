package main

import "testing"

func TestProcessName(t *testing.T) {
	for want, args := range map[string][]string{
		"vite":        {"node", "/w/node_modules/.bin/vite", "--port", "5173"},
		"next":        {"/usr/bin/node", "/w/node_modules/next/dist/bin/next.js", "dev"},
		"http.server": {"python3", "-m", "http.server", "8000"},
		"main":        {"deno", "run", "-A", "main.ts"},
		"server":      {"./server"},
		"site":        {"/x/Python.app/Contents/MacOS/Python", "site.py"},
		"":            {""},
	} {
		if got := processName(args); got != want {
			t.Errorf("processName(%q) = %q, want %q", args, got, want)
		}
	}
}
