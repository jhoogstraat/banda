// Run with: node mobile/src/state/load.check.ts
import assert from 'node:assert/strict';
import { resource } from './load.ts';

const answers: ((v: string | Error) => void)[] = [];
const r = resource(() => new Promise<string>((ok, no) => answers.push((v) => (v instanceof Error ? no(v) : ok(v)))));

// An older answer doesn't replace a newer one, and neither does its failure.
let loads = [r.load(), r.load(), r.load()];
answers[1]('new?');
answers[2]('new');
await loads[2];
answers[0](new Error('too slow'));
await Promise.all(loads);
assert.deepEqual(r.get(), { data: 'new', error: '' });

// A failure keeps what was there.
loads = [r.load()];
answers[3](new Error('offline'));
await loads[0];
assert.deepEqual(r.get(), { data: 'new', error: 'offline' });

// Trying again shows as loading, not as the last failure.
loads = [r.load()];
assert.equal(r.get().error, '');
answers[4]('again');
await loads[0];

// What answers after a sign-out isn't for the next person.
loads = [r.load()];
r.clear();
answers[5]('theirs');
await loads[0];
assert.deepEqual(r.get(), { data: undefined, error: '' });
console.log('ok');
