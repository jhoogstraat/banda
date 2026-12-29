// node src/features/diff/rows.check.ts: the diff as the rows of a list.
import assert from 'node:assert/strict';
import { locate, readDiff } from '../../../../web/src/lib/diff.ts';
import { diffRows } from './rows.ts';

const { files } = readDiff('diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-one\n+uno\ndiff --git a/b.png b/b.png\nBinary files differ\n');
const c = { path: 'a.ts', body: 'why?', ...locate(files[0].lines, 2, 2) };
const keys = (folds: Record<string, boolean>) => diffRows(files, folds, [{ c, index: 0 }], []).map((r) => r.key);
assert.deepEqual(keys({}), ['a.ts', 'a.ts:0', 'a.ts:1', 'a.ts:2', 'a.ts:2:0', 'b.png', 'b.png:0']);
assert.deepEqual(keys({ 'a.ts': false }), ['a.ts', 'b.png', 'b.png:0']); // folded: only the header stays
console.log('rows ok');
