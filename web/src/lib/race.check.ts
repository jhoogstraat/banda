// Run with: node web/src/lib/race.check.ts
import assert from 'node:assert/strict';
import { create } from '@bufbuild/protobuf';
import { parseDiff } from './diff.ts';
import { RaceEntrySchema, ThreadSchema } from './gen/banda/v1/banda_pb.js';
import { diffStats, differences, isPicked, judgePrompt, races, seconds, tryLabels, watchTries } from './race.ts';
import { keepOpen } from './stream.ts';

const thread = (id: string, raceId = '', settled = false) => create(ThreadSchema, { id, raceId, settled, model: 'claude-opus-5-5', effort: id === 'c' ? 'low' : 'high' });
assert.deepEqual(races([thread('a', 'x'), thread('b', 'y'), thread('c', 'x')]).map((r) => r.map((t) => t.id)), [['a', 'c'], ['b']]);

const diff = (line: string) => `diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1 +1 @@\n-old\n+${line}\n`;
const entries = [['a', diff('new')], ['b', diff('other')], ['c', '']].map(([id, diff]) => create(RaceEntrySchema, { thread: thread(id), diff, reply: `I am ${id}` }));
assert.deepEqual(tryLabels(entries), ['opus-5-5 · high #1', 'opus-5-5 · high #2', 'opus-5-5 · low']);

const files = entries.map((e) => parseDiff(e.diff));
assert.deepEqual(diffStats(files[0]), { files: 1, add: 1, del: 1 });
assert.deepEqual(differences(files).map((d) => [d.path, d.kind]), [['f', 'Only in 2 of 3']]);
assert.equal(differences(files.slice(0, 2))[0].kind, 'Differs');
assert.equal(differences([files[0], files[0]])[0].kind, 'Same');

const [a, b] = [create(RaceEntrySchema, { thread: thread('a') }), create(RaceEntrySchema, { thread: thread('b', '', true) })];
assert.ok(isPicked(a, [a, b]) && !isPicked(b, [a, b]) && !isPicked(a, [a]));

assert.deepEqual([seconds(59_400n), seconds(61_000n)], ['59s', '1m 1s']);
const prompt = judgePrompt(entries, 'the task');
for (const part of ['the 3 tries of "the task"', 'I am b', '+other', '(no changes)']) assert.ok(prompt.includes(part), part);
assert.ok(judgePrompt([create(RaceEntrySchema, { thread: thread('a'), diff: 'x'.repeat(40_000) })], 't').length < 32_000);

// Live: words come in bursts, a try that changed is loaded again, and nothing comes after the end.
const event = (seq: bigint, kind: unknown) => ({ event: { seq, kind } });
const said: string[] = [];
const changed: string[] = [];
const api = {
	async *watchThread({ threadId, afterSeq }: { threadId: string; afterSeq: bigint }, { signal }: { signal: AbortSignal }) {
		if (afterSeq) return void (await new Promise((done) => signal.addEventListener('abort', done)));
		for (const text of ['Hel', 'lo ', threadId]) yield event(0n, { case: 'agentTextDelta', value: { text } });
		await new Promise((done) => setTimeout(done, 80));
		yield event(1n, { case: 'agentText', value: {} });
		yield event(2n, { case: 'turnEnded', value: {} });
		yield {}; // a keepalive
	},
	raceCompare: async ({ threadIds: [id] }: { threadIds: string[] }) => ({ entries: [create(RaceEntrySchema, { thread: thread(id) })] })
};
const stop = watchTries(['a', 'b'], { api: api as never, open: keepOpen, changed: (e) => changed.push(e.thread!.id), writing: (r) => said.push(`${r.a}|${r.b}`) });
for (let i = 0; i < 200 && (changed.length < 2 || said.length < 2); i++) await new Promise((done) => setTimeout(done, 25));
assert.deepEqual([said, changed], [['Hello a|Hello b', '|'], ['a', 'b']]);
stop();
await new Promise((done) => setTimeout(done, 100));
assert.equal(said.length, 2);
console.log('race ok');
