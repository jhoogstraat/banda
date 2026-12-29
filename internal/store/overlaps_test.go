package store

import (
	"slices"
	"testing"
)

func TestReadDiff(t *testing.T) {
	diff := "diff --git a/b.go b/b.go\n--- a/b.go\n+++ b/b.go\n@@ -1 +1,2 @@\n--- x\n+diff --git a/no b/no\n+++y\n z\n" +
		"diff --git a/old name b/new name\nsimilarity index 90%\n" +
		"diff --git a/a.png b/a.png\nBinary files differ\n"
	paths, add, del := readDiff(diff)
	if want := []string{"a.png", "b.go", "new name"}; !slices.Equal(paths, want) || add != 2 || del != 1 {
		t.Fatalf("got %q +%d -%d, want %q +2 -1", paths, add, del, want)
	}
}
