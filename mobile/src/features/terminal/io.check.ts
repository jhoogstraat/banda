// node src/features/terminal/io.check.ts: what Ctrl makes of a key, and the order of output and keys.
import assert from 'node:assert/strict';
import { base64, controlled, Feed, Outbox } from './io.ts';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b64: string) => Buffer.from(b64, 'base64').toString();
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

assert.equal(controlled('c'), '\x03');
assert.equal(controlled('C'), '\x03');
assert.equal(controlled('['), '\x1b');
assert.equal(controlled(' '), '\x00');
for (const same of ['1', 'ä', '\x1b[A', 'pasted']) assert.equal(controlled(same), same);

const big = new Uint8Array(20_000).map((_, i) => i % 256);
assert.deepEqual(new Uint8Array(Buffer.from(base64([big, bytes('ü')]), 'base64')), new Uint8Array([...big, ...bytes('ü')]));

// A burst is one write; a replay shows what was shown and doesn't repeat what still waited.
const shown: string[] = [];
const feed = new Feed((data) => shown.push(text(data)));
feed.add(bytes('one '));
feed.add(bytes('two'));
await sleep(30);
assert.deepEqual(shown, ['one two']);
feed.add(bytes(' three'));
feed.replay();
await sleep(30);
assert.deepEqual(shown, ['one two', 'one two three']);
feed.clear();
feed.replay();
assert.equal(shown.length, 2);

// Only the latest output is kept.
for (let i = 0; i < 40; i++) feed.add(bytes(String(i % 10).repeat(10_000)));
shown.length = 0;
feed.replay();
assert.ok(shown[0].length <= 256 << 10 && shown[0].endsWith('9'.repeat(10_000)));

// Keys typed during a call go together with the next one, in order.
const sent: string[] = [];
const write = async (data: Uint8Array) => {
	await sleep(5);
	sent.push(new TextDecoder().decode(data));
};
const box = new Outbox();
await Promise.all(['l', 's', ' ', '-l'].map((k) => box.send(k, write)));
assert.deepEqual(sent, ['l', 's -l']);

// A call that fails says so, and the next key works again.
await assert.rejects(box.send('x', () => Promise.reject(new Error('gone'))));
await box.send('y', write);
assert.equal(sent.at(-1), 'y');
console.log('ok');
