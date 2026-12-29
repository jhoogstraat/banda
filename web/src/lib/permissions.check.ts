import assert from 'node:assert/strict';
import { changedInput, mayAnswer, narrowRule, ruleLabel } from './permissions.ts';

const thread = { ownerId: 'ann', trusted: false };
assert.ok(mayAnswer(thread, 'ann', 'ExitPlanMode'));
assert.ok(!mayAnswer(thread, 'bob', 'Bash'));
assert.ok(!mayAnswer(thread, undefined, 'Bash'));
assert.ok(mayAnswer({ ...thread, trusted: true }, 'bob', 'Bash'));
assert.ok(!mayAnswer({ ...thread, trusted: true }, 'bob', 'ExitPlanMode')); // only the owner starts the work

const input = JSON.stringify({ command: 'ls', description: 'Lists' });
assert.equal(changedInput('Bash', input, 'ls -a'), JSON.stringify({ command: 'ls -a', description: 'Lists' }));
assert.equal(changedInput('Bash', input, 'ls'), '');
assert.equal(changedInput('Bash', input), '');
assert.equal(changedInput('Read', '{"file_path":"a"}', 'b'), ''); // nothing to edit there
assert.equal(changedInput('Bash', '', 'ls'), '{"command":"ls"}');

assert.equal(ruleLabel(narrowRule('Bash', { command: 'npm test --watch' })), 'npm test …');
assert.equal(narrowRule('Bash', { command: 'ls; rm -rf /' }), '');
assert.equal(ruleLabel(narrowRule('Edit', { file_path: '/home/banda/work/src/a.ts' })), 'edits in src/');
console.log('permissions ok');
