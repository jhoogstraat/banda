// node src/features/files/tree.check.ts: the file list's folders and its search.
import assert from 'node:assert/strict';
import { entries, search } from './tree.ts';

const paths = ['README', 'a10.txt', 'a9.txt', 'src/lib/deep/x.ts', 'src/lib/deep/Y.ts', 'web/app.ts', 'web/src/app.css'];
const show = (open: Record<string, boolean>) => entries(paths, open).map((e) => `${' '.repeat(e.depth)}${e.name}${e.folder ? '/' : ''}`);

// Folders first; numbers in order; a chain of single folders is one row.
assert.deepEqual(show({}), ['src/lib/deep/', 'web/', 'a9.txt', 'a10.txt', 'README']);
assert.deepEqual(show({ 'src/lib/deep': true, web: true }), ['src/lib/deep/', ' x.ts', ' Y.ts', 'web/', ' src/', ' app.ts', 'a9.txt', 'a10.txt', 'README']);

assert.deepEqual(search(paths, 'app'), ['web/app.ts', 'web/src/app.css']);
assert.deepEqual(search(paths, 'WEB css'), ['web/src/app.css']);
assert.deepEqual(search(['app/x.ts', 'src/app.ts'], 'app'), ['src/app.ts', 'app/x.ts']); // by name first
assert.deepEqual(search(paths, 'nope'), []);

console.log('ok');
