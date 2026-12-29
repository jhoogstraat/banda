import assert from 'node:assert/strict';
import { covering, pageOf } from './pages.ts';

assert.equal(pageOf('/'), '/threads');
assert.deepEqual(pageOf('/?repo=https%3A%2F%2Fx.test%2Fa.git'), { pathname: '/new', params: { repo: 'https://x.test/a.git' } });
assert.equal(pageOf('/settings'), '/settings');
assert.equal(pageOf('/settings#github-app'), '/settings/github-app');
assert.equal(pageOf('/settings#github'), '/settings/accounts');
assert.equal(pageOf('/settings#nothing'), '/settings');
assert.deepEqual(pageOf('/settings?secret=GIT_TOKEN#secrets'), { pathname: '/settings/[page]', params: { page: 'secrets', name: 'GIT_TOKEN' } });

// A thread, a message in it, and a file of its changes.
assert.equal(pageOf('/t/abc'), '/t/abc');
assert.equal(pageOf('/t/abc?seq=7'), '/t/abc?seq=7');
assert.deepEqual(pageOf('/t/abc#42'), { pathname: '/t/[id]', params: { id: 'abc', seq: '42' } });
assert.deepEqual(pageOf('/t/abc?file=a%20b%2Fc.ts'), { pathname: '/t/[id]/diff', params: { id: 'abc', file: 'a b/c.ts' } });
assert.equal(pageOf('/t/abc/pull'), '/t/abc/pull');
assert.equal(pageOf('/compare?race=1'), '/compare?race=1');

// Only the web has these.
assert.equal(pageOf('/files/1'), undefined);
assert.equal(pageOf('/auth/logout'), undefined);
assert.equal(pageOf('/teams'), undefined);

// A page opens over a page: what covers one closes first.
assert.equal(covering(['(tabs)']), 0);
assert.equal(covering(['(tabs)', 't/[id]/index', 't/[id]/diff']), 0);
assert.equal(covering(['(tabs)', 't/[id]/index', 't/[id]/diff', 't/[id]/[sheet]', 't/[id]/[sheet]']), 2);
assert.equal(covering(['(tabs)', 'new', 'new/repo']), 2);
assert.equal(covering(['(tabs)', 't/[id]/[sheet]', 't/[id]/files']), 0);
assert.equal(covering(['(tabs)', 'settings/[page]']), 0);
console.log('pages ok');
