// Run with: node web/src/lib/tools.check.ts
// What an agent, or a tool of an MCP server, passes needn't have the shape a tool documents: showing it must not throw.
import assert from 'node:assert/strict';
import { questionsOf } from './chat-text.ts';
import type { Tool } from './events.ts';
import { asked, describe, diff, input, lines, rel, inFull, summary } from './tools.ts';

const call = (name: string, args: unknown, output?: string) =>
	({ kind: 'tool', call: { id: 't', name, inputJson: typeof args === 'string' ? args : JSON.stringify(args) }, result: output === undefined ? undefined : { output, isError: false }, children: [], seq: 1n }) as unknown as Tool;

// The usual shapes.
assert.deepEqual(diff(call('Edit', { file_path: 'a', old_string: 'x\ny', new_string: 'x\nz' })), [' x', '-y', '+z']);
assert.deepEqual(diff(call('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] })), ['-a', '+b', '@@', '-c', '+d']);
assert.equal(diff(call('Bash', { command: 'ls' })), undefined);
assert.equal(describe(call('Bash', { command: 'ls' })).detail, '$ ls');
assert.deepEqual(describe(call('Read', { file_path: '/home/banda/work/a.ts', offset: 3 }, 'one\ntwo')), { label: 'Read', detail: 'a.ts:3', meta: '2 lines' });

// Any other shape is shown as text.
const names = ['Bash', 'Edit', 'MultiEdit', 'Write', 'Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'TaskCreate', 'TaskUpdate', 'mcp__x__y'];
const odd = [null, 0, 7, true, [], ['a', 1], {}, { a: { b: 1 } }];
const keys = ['file_path', 'command', 'pattern', 'path', 'url', 'query', 'description', 'subagent_type', 'subject', 'taskId', 'status', 'offset', 'content', 'old_string', 'new_string', 'edits', 'output_mode'];
for (const name of names) {
	for (const args of ['', 'not json', 'null', '[]', '"text"', '3']) for (const v of Object.values(describe(call(name, args, 'out')))) assert.equal(typeof v, 'string');
	for (const value of odd) {
		const tool = call(name, Object.fromEntries(keys.map((k) => [k, value])), 'out');
		for (const v of Object.values(describe(tool))) assert.equal(typeof v, 'string', `${name} ${JSON.stringify(value)}`);
		for (const line of diff(tool) ?? []) assert.equal(typeof line, 'string');
	}
}
assert.deepEqual(diff(call('MultiEdit', { edits: [null, 'x', { old_string: 1, new_string: ['a'] }] })), ['@@', '@@', '-1', '+["a"]']);
assert.equal(rel({ a: 1 }), '{"a":1}');
assert.deepEqual(lines(undefined), []);

// An approval shows the request's own input, whole, and once answered what it ran with.
const cut = call('Bash', { command: 'echo a' });
const req = { toolName: 'Bash', inputJson: '{"command":"echo a; rm b"}' };
assert.equal(input(asked({ req, tool: cut } as never)).command, 'echo a; rm b');
assert.equal(input(asked({ req, tool: cut, resolved: { updatedInputJson: '{"command":"echo c"}' } } as never)).command, 'echo c');

const q = { question: 'Which?', header: 'Pick', multiSelect: false, options: [{ label: 'A', description: 'the first' }] };
assert.deepEqual(questionsOf(JSON.stringify({ questions: [q] })), [q]);
for (const bad of ['', 'null', '3', '{}', '{"questions":null}', '{"questions":"x"}', '{"questions":{"a":1}}', '{"questions":[null,3]}']) assert.deepEqual(questionsOf(bad), []);
assert.deepEqual(questionsOf('{"questions":[{"question":7,"options":["A",{"label":2},null]}]}'), [
	{ question: '7', header: undefined, multiSelect: false, options: [{ label: 'A' }, { label: '2', description: undefined }, { label: '', description: undefined }] }
]);
assert.deepEqual(questionsOf('{"questions":[{"question":"a","options":"x"}]}')[0].options, []);

// Several steps fold into one line.
const step = (name: string, input: unknown, isError?: boolean) => ({ ...call(name, input), result: isError === undefined ? undefined : { isError, output: 'Exit code 1' } }) as never;
assert.deepEqual(summary([step('Read', { file_path: 'a.ts' }, false), { kind: 'thinking', text: 'hm' }, step('Bash', { command: 'ls' }, true), step('Bash', { command: 'pwd' })]), { title: 'Used 3 tools', latest: '$ pwd', failed: 1, running: true });
assert.deepEqual(summary([{ kind: 'thinking', text: 'hm' }]), { title: 'Thought', latest: '', failed: 0, running: false });

// What the stream cut is loaded again; what can't be keeps what there is.
const known = { ...cut, seq: 4n, resultSeq: 5n, result: { output: 'cut', isError: false } } as never;
const whole = await inFull(known, async (seq) => (seq === 4n ? { kind: { case: 'toolCall', value: { id: 't', name: 'Bash', inputJson: '{"command":"all of it"}' } } } : undefined) as never);
assert.equal(input({ ...cut, ...whole } as never).command, 'all of it');
assert.equal(whole.result?.output, 'cut');

console.log('tools ok');
