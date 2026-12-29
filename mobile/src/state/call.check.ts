// Run with: node mobile/src/state/call.check.ts
import assert from 'node:assert/strict';
import { caller, type CallState } from './call.ts';

const shown: CallState[] = [];
const show = (s: CallState) => void shown.push(s);
const run = caller(show);
/** A call that ends when told to. */
function held() {
	let end!: (error?: string) => void;
	const over = new Promise<string>((ok, no) => (end = (error) => (error ? no(new Error(error)) : ok('done'))));
	return { end, call: () => (calls++, over) };
}
let calls = 0;

// A second tap while one runs does nothing.
let one = held();
let first = run(one.call, { key: 'accept' });
assert.equal(shown.at(-1)!.running, 'accept');
assert.equal(await run(held().call), undefined);
assert.equal(calls, 1);
one.end();
assert.deepEqual(await first, { result: 'done' });
assert.equal(shown.at(-1)!.running, undefined);

// What it failed with goes as soon as it is tried again.
one = held();
first = run(one.call);
one.end('Not now');
assert.deepEqual(await first, { error: 'Not now' });
assert.deepEqual(shown.at(-1)!, { running: undefined, error: 'Not now' });
one = held();
first = run(one.call, { stay: true });
assert.deepEqual(shown.at(-1)!, { running: '', error: '' });

// Stays busy after the answer that worked.
one.end();
await first;
assert.equal(shown.at(-1)!.running, '');
assert.equal(await run(held().call), undefined);

// Values picked one after the other are all set, and the failure of one stays while another ends.
const set = caller(show);
const [a, b] = [held(), held()];
const both = [set(a.call, { always: true }), set(b.call, { always: true })];
a.end('No such model');
await both[0];
assert.deepEqual(shown.at(-1)!, { running: '', error: 'No such model' });
b.end();
await both[1];
assert.deepEqual(shown.at(-1)!, { error: 'No such model' });
console.log('ok');
