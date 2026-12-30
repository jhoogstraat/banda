// The store under load: no pool deadlocks, long threads stay fast, no needless events, slow watchers catch up.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DB, expect, listen, sql, test } from './fixtures.ts';

// B4: Update's closure once queried the pool while its transaction held a connection and the thread's lock.
test('with a one-connection pool, approving a teammate’s turn does not deadlock', async ({ as, startApi }) => {
	const api = await startApi({}, { query: 'pool_max_conns=1' });
	const [alice, bob] = [await as('alice', api).apiKey(), as('bob', api)];
	const t = await alice.ready();
	const seq = await t.as(bob).request('@agent go');
	await alice.threads.resolveTurn({ threadId: t.id, requestSeq: seq, approve: true }, { timeoutMs: 5000 });
	expect((await t.get()).turnRequests).toBe(0);
});

// B11: posts, approvals and forks loaded every event since the last delivery (or all of them), tool outputs included.
test('a 20k-event thread: posting, resolving turn requests and forking stay fast', async ({ as }) => {
	const [alice, bob] = [await as('alice').apiKey(), as('bob')];
	const seed = async (events: number) => {
		const { stdout } = await promisify(execFile)('../deploy/long-thread.sh', [String(events)], { env: { ...process.env, DB, OWNER: alice.id } });
		const t = alice.thread(stdout.trim());
		await t.get(); // connected
		return t;
	};
	const [t, short] = [await seed(20000), await seed(25)];
	// The fastest of five of each, in turns, so a busy moment slows them all; they took 140-200 ms each.
	const fastest = async (...calls: ((i: number) => Promise<unknown>)[]) => {
		const ms = calls.map(() => Infinity);
		for (let i = 0; i < 5; i++) {
			for (const [n, call] of calls.entries()) {
				const start = performance.now();
				await call(i);
				ms[n] = Math.min(ms[n], Math.round(performance.now() - start));
			}
		}
		return ms;
	};
	// What the 20k events add to a post, and below to a fork, which also starts a thread and its sandbox.
	const [post, shortPost] = await fastest(() => t.as(bob).send('a note'), () => short.as(bob).send('a note'));
	for (let i = 0; i < 5; i++) await t.as(bob).send('@agent go');
	const requests = (await t.events()).filter((e) => e.kind.case === 'turnRequest').map((e) => e.seq);
	const [resolve] = await fastest((i) => t.resolve(requests[i], i === 4));
	// The start took 800 ms from the third fork in a row while client-go held the API to 5 Kubernetes
	// requests a second.
	const [fork, shortFork] = await fastest(() => alice.threads.fork({ threadId: t.id }), () => alice.threads.fork({ threadId: short.id }));
	expect(shortFork, 'a fork of a one-turn thread').toBeLessThan(300);
	// Against loading all 20k events, so a slower machine (Actions) is measured by its own speed. A fork,
	// the slowest of them, adds 0.03 to 0.04 of a load; when it read all events in the API it was 0.23 to 0.39.
	const [load] = await fastest(() => t.events());
	const added = { post: post - shortPost, resolve, fork: fork - shortFork };
	expect(Math.max(...Object.values(added)) / load, `ms: ${JSON.stringify({ ...added, load })}`).toBeLessThan(0.15);
});

// B14: the runner reports the diff after every turn, and each report was a diffChanged that made every viewer fetch it.
// It reported a turn's diff after its end, too: whoever read the thread as the turn ended could miss its changes.
test('a turn’s changes are in the thread’s diff by the time it ends; one that changes no file stores no diffChanged', async ({ as }) => {
	const t = await as('alice').ready(); // writes hello1.txt
	await t.say('e2e-noop');
	await t.say('write another');
	const kinds = (await t.events()).map((e) => e.kind.case).filter((k) => k === 'diffChanged' || k === 'turnEnded');
	expect(kinds).toEqual(['diffChanged', 'turnEnded', 'turnEnded', 'diffChanged', 'turnEnded']);
});

// B20: a watcher whose buffer overflowed was dropped and reconnected, flickering presence and losing the stream.
test('a watcher that falls behind catches up from the store: the same events as a fresh load, no duplicates or gaps', async ({ as, startApi }) => {
	const api = await startApi({ WATCH_BUFFER: '4' });
	const alice = as('alice', api);
	const t = await alice.ready({ prompt: 'e2e-noop' });
	const watch = listen((signal) => alice.threads.watchThread({ threadId: t.id }, { signal }));
	const seen = () => watch.got.flatMap((r) => r.event ?? []);
	await t.say('e2e-deltas:2000 go');
	const stored = (await t.events()).map((e) => e.seq);
	const last = stored.at(-1)!; // the push's may come after it
	await watch.until(() => seen().some((e) => e.seq === last), 'the last stored event');
	watch.stop();
	expect(seen().filter((e) => e.seq > 0n && e.seq <= last).map((e) => e.seq)).toEqual(stored);
	expect(seen().filter((e) => e.kind.case === 'agentTextDelta').length).toBeLessThan(2000); // it did fall behind
});

// Applying the schema takes table locks even when nothing changes: a starting API waited for (or deadlocked with) live traffic.
test('an API starts while another holds a lock on its tables: a current schema is not applied again', async ({ startApi }) => {
	const api = await startApi();
	void sql(`BEGIN; LOCK TABLE threads IN ACCESS SHARE MODE; SELECT pg_sleep(120); COMMIT`, api.db).catch(() => {});
	const locked = `SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE c.relname = 'threads' AND l.granted`;
	await expect.poll(() => sql(locked, api.db)).not.toBe('0');
	await api.restart(); // gives up after 30 s
	await sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(120)%' AND pid <> pg_backend_pid()`, api.db);
});
