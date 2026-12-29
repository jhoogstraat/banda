// Run with: node web/src/lib/projects.check.ts
import assert from 'node:assert/strict';
import { create } from '@bufbuild/protobuf';
import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import { BriefResponseSchema, Status, ThreadSchema } from './gen/banda/v1/banda_pb.js';
import { branchOf, briefSections, matches, nameOf, noRepo, overlapsWith, projectsOf, undo } from './projects.ts';

const t = { title: 'Fix the login', repoUrl: 'https://github.com/acme/shop.git' };
const found = (text: string, project = '') => matches(t, { project, text });

// By title or the project's name, not by its host: "github" isn't in every thread.
assert.ok(found('LOGIN') && found(' shop ') && found('acme/sh') && found(''));
assert.ok(!found('github') && !found('https') && !found('.git'));
assert.ok(found('', t.repoUrl) && !found('', noRepo) && !found('login', noRepo));
assert.ok(matches({ title: '', repoUrl: '' }, { project: noRepo, text: 'no repo' }));
assert.equal(overlapsWith({ overlaps: [], overlapCount: 0 }), '');
assert.equal(overlapsWith({ overlaps: [{ title: 'a' }, { title: '' }], overlapCount: 2 }), 'Overlaps with a, Untitled thread');
assert.equal(overlapsWith({ overlaps: [{ title: 'a' }], overlapCount: 5 }), 'Overlaps with a and 4 more');
assert.deepEqual(projectsOf([t, { repoUrl: '' }, t]), [t.repoUrl, noRepo]);

const users = [{ id: 'u1', name: 'Ada' }];
assert.deepEqual(['u1', 'gone', 'agent:0123456789'].map((id) => nameOf(users, id)), ['Ada', 'gone', 'Agent · 012345']);

const brief = create(BriefResponseSchema, { finished: [{ threadId: 'a' }], settled: [{ threadId: 'b' }] });
assert.deepEqual(briefSections(brief).map(([title]) => title), ['Finished', 'Settled']);

// The latest thread on the repository says which branch the next one starts from; a failed one doesn't, nor a sub-thread, which starts from its parent's.
const on = (baseBranch: string, at: number, status = Status.SUSPENDED, repoUrl = 'a') => create(ThreadSchema, { baseBranch, repoUrl, status, createdAt: timestampFromMs(at) });
const threads = [on('old', 1), on('new', 2), on('typo', 3, Status.ERRORED), on('other', 4, Status.SUSPENDED, 'b'), { ...on('banda/parent', 5), parentId: 'p' }];
assert.deepEqual(['a', 'b', 'c'].map((repoUrl) => branchOf(threads, repoUrl)), ['new', 'other', 'main']);

// A refused change takes back what it set, not what was picked meanwhile, there or beside it.
const was = { model: 'a', effort: 'low' };
assert.deepEqual(undo({ model: 'b', effort: 'high' }, { model: 'b' }, was), { model: 'a' });
assert.deepEqual(undo({ model: 'c', effort: 'low' }, { model: 'b' }, was), {});
console.log('ok');
