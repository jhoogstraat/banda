// node src/state/chat-view.check.ts: a row is a new object exactly when its item changed.
import assert from 'node:assert/strict';
import { apply, newChat, prepend } from '../../../web/src/lib/events.ts';
import type { Event } from '../../../web/src/lib/gen/banda/v1/banda_pb.js';
import { rows } from './chat-view.ts';

const chat = newChat();
const ev = (seq: number, c: string, value: object, actor = 'agent') => ({ seq: BigInt(seq), actor, kind: { case: c, value } }) as unknown as Event;
const call = (id: string, parentToolCallId = '') => ({ id, name: 'Bash', inputJson: '{}', parentToolCallId });

apply(chat, ev(10, 'message', { text: 'hi', review: [], attachments: [] }, 'alice'));
apply(chat, ev(11, 'toolCall', call('a')));
const one = rows(chat, []);
assert.equal(one.length, 2);
assert.equal(rows(chat, one), one, 'nothing changed: the same list');

apply(chat, ev(12, 'toolResult', { toolCallId: 'a', output: 'x' }));
const two = rows(chat, one);
assert.equal(two[0], one[0], 'the message did not change');
assert.notEqual(two[1], one[1], 'the steps got a result');
const steps = (r: { item: unknown }) => (r.item as { steps: { result?: unknown }[] }).steps;
assert.ok(steps(two[1])[0].result && !steps(one[1])[0].result, 'the new row shows the result, the old one still reads as it did');

apply(chat, ev(13, 'toolCall', call('b', 'a')));
const three = rows(chat, two);
assert.notEqual(three[1], two[1], "a subagent's call");
apply(chat, ev(14, 'toolResult', { toolCallId: 'b', output: 'y' }));
const four = rows(chat, three);
assert.notEqual(four[1], three[1], "a subagent's result");
apply(chat, ev(20, 'toolCall', call('z')));
const more = rows(chat, four);
assert.equal(steps(more[1])[0], steps(four[1])[0], 'a call that did not change stays the same object');

apply(chat, ev(15, 'permissionRequested', { id: 'p', toolCallId: 'c', toolName: 'Bash', inputJson: '{}' }));
const five = rows(chat, more);
apply(chat, ev(16, 'permissionVoted', { id: 'p', answers: { q: 'yes' } }, 'bob'));
const six = rows(chat, five);
assert.notEqual(six[2], five[2], 'a vote');
apply(chat, ev(17, 'permissionResolved', { id: 'p' }, 'alice'));
assert.notEqual(rows(chat, six)[2], six[2], 'an answer');

const before = rows(chat, six);
prepend(chat, [ev(1, 'message', { text: 'older', review: [], attachments: [] }, 'alice')]);
const after = rows(chat, before);
assert.equal(after.length, before.length + 1);
assert.equal(after[1], before[0], 'older history leaves the loaded rows alone');
console.log('chat-view ok');
