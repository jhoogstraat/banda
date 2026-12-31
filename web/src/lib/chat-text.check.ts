import assert from 'node:assert/strict';
import { answerOf, draftOf, failedStep, mentionLine, noPush, pick, questionsOf, repoFixable, switchText, typeOther } from './chat-text.ts';
import type { Item } from './events.ts';
import { SetupState, Status, type Thread } from './gen/banda/v1/banda_pb.js';

const [one, several] = questionsOf(
	JSON.stringify({ questions: [{ question: 'Which color?', options: ['Red', { label: 'Blue', description: 'Calm' }] }, { question: 'Which pages?', multiSelect: true, options: ['Home', 'About'] }] })
);
const none = draftOf(one);
const answer = (q: typeof one, d: typeof none) => answerOf(q, d.picks, d.other);
assert.equal(answer(one, none), '');

// One answer: an option or a text, whichever came last.
assert.equal(answer(one, pick(one, pick(one, none, 'Red'), 'Blue')), 'Blue');
assert.equal(answer(one, typeOther(one, pick(one, none, 'Red'), 'Green')), 'Green');
assert.equal(answer(one, pick(one, typeOther(one, none, 'Green'), 'Red')), 'Red');
assert.equal(answer(one, typeOther(one, pick(one, none, 'Red'), '')), 'Red');

// Several: options and a text.
const both = typeOther(several, pick(several, pick(several, none, 'Home'), 'About'), 'Shop');
assert.equal(answer(several, both), 'Home, About, Shop');
assert.equal(answer(several, pick(several, both, 'Home')), 'About, Shop');

// An earlier vote is where a change starts.
assert.deepEqual(draftOf(one, { 'Which color?': 'Blue' }), { picks: ['Blue'], other: '' });
assert.deepEqual(draftOf(one, { 'Which color?': 'Green' }), { picks: [], other: 'Green' });
assert.deepEqual(draftOf(several, { 'Which pages?': 'Home, About' }), { picks: ['Home', 'About'], other: '' });

// The quiet lines, as they read.
const line = (item: unknown) => {
	const l = mentionLine(item as Item, (id) => id, 't1')!;
	return [`${l.before ?? ''}${l.subject ?? ''}${l.after ?? ''}`, l.href];
};
assert.deepEqual(line({ kind: 'lineageUpdate', actor: 'ann', value: { threadId: 'c', title: 'Build', status: Status.STARTING, text: '' } }), ['Build was spawned by ann', '/t/c']);
assert.deepEqual(line({ kind: 'lineageUpdate', actor: 'agent', value: { threadId: 'c', title: 'Build', status: Status.AWAITING_INPUT, text: 'Done' } }), ['Build finished: Done', '/t/c']);
assert.deepEqual(line({ kind: 'overlap', value: { threadId: 'o', title: '', ownerId: 'bob', paths: ['a', 'b'] } }), ['Now overlaps with Untitled thread by bob: a, b', '/t/o']);
assert.deepEqual(line({ kind: 'portOpened', value: { port: 3000, process: '' } }), ['Something is listening on :3000', '/t/t1/browser?port=3000']);
assert.deepEqual(line({ kind: 'forkNote', actor: 'ann', value: { threadId: 'f', title: 'Other way', turn: 2, picked: false } }), ['ann forked this after turn 2: Other way', '/t/f']);
assert.deepEqual(line({ kind: 'forkNote', actor: 'ann', value: { threadId: 't1', title: 'This', picked: true } }), ['ann picked this try.', undefined]);

assert.deepEqual(noPush('To push, connect GitHub in Settings').action?.href, '/settings#github');
assert.equal(noPush('To push, connect GitHub in Settings').says, 'To push, connect GitHub');
assert.match(noPush('`origin` needs GIT_TOKEN').action!.href, /secret=GIT_TOKEN/);
assert.deepEqual(noPush('`origin` is read-only'), { says: 'origin is read-only' });

const setup = (id: string) => [{ kind: 'setup', key: 1, steps: [{ id: 'mise', state: SetupState.DONE }, { id, state: SetupState.FAILED }] }] as unknown as Item[];
const stopped = { ownerId: 'ann', repoUrl: 'https://x.test/a', status: Status.ERRORED } as Thread;
assert.equal(failedStep(setup('checkout'), 'Setup failed: Checkout')?.id, 'checkout');
assert.equal(failedStep(setup('checkout'), 'Out of memory'), undefined);
assert.ok(repoFixable(stopped, 'ann', setup('checkout'), 'Setup failed: Checkout'));
assert.ok(!repoFixable(stopped, 'bob', setup('checkout'), 'Setup failed: Checkout'));
assert.ok(!repoFixable(stopped, 'ann', setup('tools'), 'Setup failed: Tools'));
// Only what changed of the model and the thinking level.
const to = (toModel: string, toEffort: string) => switchText({ fromModel: 'claude-opus-5-6', fromEffort: 'high', toModel, toEffort });
assert.equal(to('claude-opus-5-6', 'xhigh'), 'high → xhigh');
assert.equal(to('claude-sonnet-5-6', 'high'), 'opus-5-6 → sonnet-5-6');
assert.equal(to('claude-sonnet-5-6', 'low'), 'opus-5-6 high → sonnet-5-6 low');
assert.equal(switchText(undefined), '');
console.log('chat-text ok');
