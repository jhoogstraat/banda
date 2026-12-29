import assert from 'node:assert/strict';
import type { Item } from '../../../../web/src/lib/events.ts';
import { emptyFeed, feedOf } from './feed-rows.ts';

const text = (key: number, text = 'x'): Item => ({ key, seq: BigInt(key), actor: 'agent', kind: 'text', text });
const ids = (f: { list: { id: string }[] }) => f.list.map((r) => r.id);

const one = [text(1)];
let feed = feedOf(emptyFeed, one, '');
assert.deepEqual(ids(feed), ['1']);
assert.equal(feedOf(feed, one, ''), feed, 'nothing changed: the same feed');

// The streamed text is the last row, and only it changes while it grows.
const first = feed.list[0];
feed = feedOf(feed, one, 'Hel');
assert.deepEqual(ids(feed), ['1', 'text-0']);
feed = feedOf(feed, one, 'Hello');
assert.deepEqual(ids(feed), ['1', 'text-0']);
assert.equal(feed.list[0], first);

// Done: its row keeps the streamed one's id, also later and after older history came in front.
const two = [...one, text(2, 'Hello')];
feed = feedOf(feed, two, '');
assert.deepEqual(ids(feed), ['1', 'text-0']);
feed = feedOf(feed, [text(-5), ...two], '');
assert.deepEqual(ids(feed), ['-5', '1', 'text-0']);

// The next text is another row, also when it begins in the same moment.
feed = feedOf(feed, two, 'One');
feed = feedOf(feed, [...two, text(3, 'One')], 'Two');
assert.deepEqual(ids(feed), ['1', 'text-0', 'text-1', 'text-2']);

// A stream cut off (a lost connection) leaves no row behind.
feed = feedOf(feed, [...two, text(3, 'One')], '');
assert.deepEqual(ids(feed), ['1', 'text-0', 'text-1']);

console.log('feed-rows ok');
