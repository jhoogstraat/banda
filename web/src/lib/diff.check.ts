import assert from 'node:assert/strict';
import { locate, notesOf, range, readDiff, startsOpen } from './diff.ts';

const diff = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,2 @@
-one
+uno
 two
@@ -9 +9 @@
-nine
diff --git a/b.png b/b.png
Binary files differ
`;
const { files, cut, error } = readDiff(diff);
assert.deepEqual([files.map((f) => f.path), cut, error], [['a.ts', 'b.png'], '', '']);
assert.ok(startsOpen(files[0]));

// A comment sits at the line it ends at, and is gone from there once the line reads differently.
const c = { path: 'a.ts', body: 'why?', ...locate(files[0].lines, 1, 2) };
assert.deepEqual([c.startLine, c.endLine, c.old], [1, 1, false]);
assert.deepEqual([...notesOf(files[0], [{ c, index: 0 }, { c: { ...c, code: '+dos' }, by: 'bob' }])], [[2, [{ c, index: 0 }]]]);
assert.equal(notesOf(files[1], [{ c }]).size, 0);

// A range leaves out hunk headers at its ends, in either direction; one alone is nothing to comment on.
assert.deepEqual(range(files[0].lines, 5, 3), { from: 3, to: 5 });
assert.deepEqual(range(files[0].lines, 0, 2), { from: 1, to: 2 });
assert.equal(range(files[0].lines, 4, 4), undefined);

// What the runner says instead of, or after, a diff (cmd/runner/push.go).
assert.equal(readDiff('git read-tree failed: fatal: no HEAD\n').error, 'git read-tree failed: fatal: no HEAD');
const long = readDiff(`${diff}\n… diff truncated at 1 MiB`);
assert.equal(long.cut, 'diff truncated at 1 MiB');
assert.equal(long.files.length, 2);
assert.equal(readDiff('').files.length, 0);

console.log('diff ok');
