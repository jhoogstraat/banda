// Run: node src/features/browser/address.check.ts
import assert from 'node:assert/strict';
import { addressOf, allowed, darkCanvas, inside } from './address.ts';

const origin = 'http://192.168.0.30:8788';
assert.equal(addressOf(`${origin}/`, origin), '/');
assert.equal(addressOf(`${origin}/login?x=1#top`, origin), '/login?x=1#top');
assert.equal(addressOf(`${origin}/__banda/open?path=%2Fdocs%3Fq%3D1&token=secret`, origin), '/docs?q=1', 'the token never shows');
assert.equal(addressOf('https://example.com/a', origin), 'https://example.com/a');
assert.equal(inside('http://192.168.0.30:87889/', origin), false, 'another port that starts alike');
assert.equal(inside('http://192.168.0.30:8788.evil.test/', origin), false);
assert.equal(inside(`${origin}/`, ''), false);
for (const url of ['https://example.com', 'about:blank', 'blob:http://x/1', 'data:text/html,hi']) assert.ok(allowed(url), url);
for (const url of ['banda://t/1', 'exp://192.168.0.30:8084', 'javascript:alert(1)', 'tel:123', 'file:///etc/passwd']) assert.ok(!allowed(url), url);

assert.equal(darkCanvas('normal ', true), false, 'a page that says nothing is made for white');
assert.equal(darkCanvas('normal light dark', true), true);
assert.equal(darkCanvas('normal light dark', false), false);
assert.equal(darkCanvas('dark ', false), true);
console.log('ok');
