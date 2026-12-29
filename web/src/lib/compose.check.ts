// Suggestions while typing, what a post says it does, a failed post's return and the mentions in a text.
import assert from 'node:assert/strict';
import { complete, mentions, outcome, putBack, suggest } from './compose.ts';
import type { SlashCommand, User } from './gen/banda/v1/banda_pb.js';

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
assert.match(says({ text: '@alice look', person: true }), /not the agent/);
assert.equal(says({ text: '@alice @agent look', person: true }), '');
assert.match(says({ text: 'hello', chat: true }), /to the team/);
assert.equal(says({ text: '@agent hello', chat: true }), 'Asks the agent');
assert.equal(says({ text: 'hello', owner: false }), '');
assert.equal(says({ text: '@agent go', owner: false }), 'Suggests this prompt to carol');
assert.equal(says({ text: '@agent go', owner: false }, { teammateTurns: true }), 'Asks carol to run this turn');
assert.equal(says({ text: '@agent go', owner: false }, { teammateTurns: true, trusted: true }), 'Asks the agent right away');

const box = (text: string, review: never[] = []) => ({ text, files: [], review });
assert.equal(putBack(box(''), box('first')).text, 'first');
assert.equal(putBack(box('second'), box('first')).text, 'first\nsecond');
assert.equal(putBack(box('second'), box('')).text, 'second', 'a message of files alone');

assert.deepEqual(mentions('hi @bobby and @bob, @agent go', ['bob', 'bobby', '']), ['hi ', '@bobby', ' and ', '@bob', ', ', '@agent', ' go']);
assert.deepEqual(mentions('see @agents', []), ['see @agents'], 'another word');
assert.deepEqual(mentions('a@b (c)', ['x (y)']), ['a@b (c)']);
console.log('compose ok');
