// Suggestions while typing, what a post says it does, a failed post's return and the mentions in a text.
import assert from 'node:assert/strict';
import { adopt, complete, mentions, outcome, placeholder, putBack, suggest, teamOnly } from './compose.ts';
import { Mode, type Message, type SlashCommand, type Thread, type User } from './gen/banda/v1/banda_pb.js';

const commands = [{ name: 'compact' }, { name: 'review' }] as SlashCommand[];
const people = [{ id: 'a', name: 'alice' }, { id: 'v', name: 'Ada van Dam' }] as User[];
const names = (before: string) => suggest(before, commands, people).map((s) => s.name);

assert.deepEqual(names('hi @'), ['agent', 'alice', 'Ada van Dam']);
assert.deepEqual(names('hi @ada v'), ['Ada van Dam'], 'names may hold spaces, any case');
assert.deepEqual(names('mail me@a'), [], 'not in the middle of a word');
assert.deepEqual(names('@agent '), [], 'done');
assert.deepEqual(names('/'), ['compact', 'review']);
assert.deepEqual(names('/re'), ['review']);
assert.deepEqual(names('/review'), [], 'typed in full');
assert.deepEqual(names('see /re'), [], 'only at the start');

assert.deepEqual(complete('ask @al about it', 7, { name: 'alice' }), { text: 'ask @alice  about it', caret: 11 });
assert.deepEqual(complete('/re the diff', 3, { name: 'review', slash: commands[1] }), { text: '/review  the diff', caret: 8 });

const says = (writing: Partial<Parameters<typeof outcome>[1]>, t = {}) => outcome({ teammateTurns: false, trusted: false, ...t }, { text: '', owner: true, chat: false, person: false, theirs: 'carol', ...writing });
assert.equal(says({ text: 'fix it' }), '', 'the ordinary case says nothing');
const hidden = (ask: string) => `Hidden from the agent. Add @agent to ${ask}.`;
assert.equal(says({ text: '@alice look', person: true }), hidden('ask it'));
assert.equal(says({ text: '@alice @agent look', person: true }), '');
assert.equal(says({ text: 'hello', chat: true }), hidden('ask it'));
assert.equal(says({ chat: true }), '', 'nothing written yet: the placeholder says it');
assert.equal(says({ chat: true, files: true }), hidden('ask it'), 'files alone');
assert.equal(says({ files: true }), '', 'the owner’s files start a turn');
assert.equal(says({ review: true }), hidden('ask it'), 'the owner’s review without @agent starts none, in agent mode too');
assert.equal(says({ text: '@agent hello', chat: true }), 'Asks the agent');
assert.equal(says({ text: 'hello', owner: false }), hidden('suggest a prompt'));
assert.equal(says({ text: 'hello', owner: false }, { teammateTurns: true }), hidden('request a turn'));
assert.equal(says({ text: 'hello', owner: false }, { teammateTurns: true, trusted: true }), hidden('ask it'));
assert.equal(says({ text: '@agent go', owner: false }), 'Suggests this prompt to carol');
assert.equal(says({ text: '@agent go', owner: false }, { teammateTurns: true }), 'Asks carol to run this turn');
assert.equal(says({ text: '@agent go', owner: false }, { teammateTurns: true, trusted: true }), 'Asks the agent right away');

const writing = { text: 'hello', owner: true, chat: true, person: false, theirs: 'carol' };
assert.deepEqual([writing, { ...writing, chat: false }, { ...writing, text: '@agent hello' }].map(teamOnly), [true, false, false]);

const boxSays = (t: Partial<Thread>, owner = true) => placeholder({ ownerId: 'c', mode: Mode.CHAT, ...t } as Thread, owner, () => 'carol');
assert.equal(boxSays({}), 'Message the team — the agent only sees @agent messages');
assert.equal(boxSays({ mode: Mode.AGENT }), 'Ask the agent…');
assert.equal(boxSays({ teammateTurns: true }, false), 'Reply to carol, hidden from the agent — @agent to request a turn');
assert.match(boxSays({}, false), /^Only carol runs the agent/);

// A proposal sent as it is: the owner's own message, with fresh comments and the uploads it had.
const comment = { path: 'a.ts', startLine: 1, endLine: 2, old: false, code: '+a', body: '@alice see' };
const proposed = { text: '', review: [{ $typeName: 'banda.v1.ReviewComment', ...comment }], attachments: [{ id: 'f', name: 'dot.png' }] } as unknown as Message;
assert.deepEqual(adopt(proposed, people, 'v'), {
	text: '@agent please address these review comments.', review: [comment], mentionsAgent: true, mentionedUserIds: ['a'], attachments: [{ id: 'f' }]
});
assert.equal(adopt({ ...proposed, text: 'go', review: [] }, people).text, 'go', 'never rewritten');
assert.equal(adopt({ ...proposed, text: 'go', review: [] }, people).mentionsAgent, true);

const box = (text: string, review: never[] = []) => ({ text, files: [], review });
assert.equal(putBack(box(''), box('first')).text, 'first');
assert.equal(putBack(box('second'), box('first')).text, 'first\nsecond');
assert.equal(putBack(box('second'), box('')).text, 'second', 'a message of files alone');

assert.deepEqual(mentions('hi @bobby and @bob, @agent go', ['bob', 'bobby', '']), ['hi ', '@bobby', ' and ', '@bob', ', ', '@agent', ' go']);
assert.deepEqual(mentions('see @agents', []), ['see @agents'], 'another word');
assert.deepEqual(mentions('a@b (c)', ['x (y)']), ['a@b (c)']);
console.log('compose ok');
