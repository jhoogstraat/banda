// What runs in a thread's environment: the terminal, secrets, files and the preview.
import { request } from '@playwright/test';
import { expect, freePort, kube, listen, refused, sql, Status, test, type User } from './fixtures.ts';

test('the owner’s secrets are in the environment (no API key), and redacted from files, the diff and the database', { tag: '@key' }, async ({ as }) => {
	const alice = as('alice');
	const secret = `e2e-secret-${Date.now()}`;
	await alice.settings.setSecret({ name: 'E2E_SECRET', value: secret });
	const t = await alice.ready();
	const out = await t.terminal('printf %s $E2E_SECRET > leak.txt; echo secret-$E2E_SECRET key-${ANTHROPIC_API_KEY:-none}');
	expect(out).toContain(`secret-${secret} key-none`);
	expect((await alice.threads.readFile({ threadId: t.id, path: 'leak.txt' })).content).toBe('[redacted]');
	await test.step('secrets are redacted from the diff', async () => {
		await t.say('keep going');
		expect(await t.diff('[redacted]')).not.toContain(secret);
	});
	await test.step('a reply that spells one out is redacted while it streams', async () => {
		t.watch();
		await t.say('e2e-spell e2e-noop');
		const shown = () => t.seen.map((e) => (e.kind.case === 'agentTextDelta' ? e.kind.value.text : '')).join('');
		await expect.poll(shown).toContain('It is [redacted].');
		expect(shown()).not.toContain('e2e-secret');
	});
	await test.step('no secret value reached the database', async () => {
		expect(await sql(`select count(*) from events where body::text like '%${secret}%'`)).toBe('0');
	});
});

/** How the thread's environment is, as someone who opens the thread now hears it. */
function environment(u: User, threadId: string) {
	const l = listen((signal) => u.threads.watchThread({ threadId, tail: 1 }, { signal }));
	return { ...l, last: () => l.got.flatMap(({ event }) => (event?.kind.case === 'live' ? [event.kind.value] : [])).at(-1) };
}

test('the preview lists the dev server the agent started, to teammates too, and serves it only with the cookie from PreviewOpen; paused, it says so and wakes for its owner only', { tag: '@key' }, async ({ as }) => {
	const bob = as('bob');
	const t = await as('alice').ready();
	const port = await freePort();
	await t.say(`start the preview on :${port}`);
	const up = environment(bob, t.id);
	await expect.poll(up.last, { timeout: 60_000 }).toMatchObject({ running: true, ports: [{ port, process: 'http.server' }] });
	up.stop();
	// The chat says so once: a port that starts listening while the runner is connected.
	await t.waitForEvent((e) => e.kind.case === 'portOpened', 'portOpened');
	expect(await t.of('portOpened')).toMatchObject([{ port, process: 'http.server' }]);

	await test.step('the preview serves the page and its absolute-path asset, only with the cookie from PreviewOpen', async () => {
		const { url } = await bob.threads.previewOpen({ threadId: t.id, port, path: '/' });
		const origin = url.split('/__banda/')[0];
		const browser = await request.newContext(); // keeps the cookie
		expect(await (await browser.get(url)).text()).toContain('e2e-preview-page');
		expect(await (await browser.get(`${origin}/assets/app.js`)).text()).toContain('e2e-preview-asset');
		expect((await fetch(`${origin}/assets/app.js`)).status).toBe(401);
		expect((await fetch(`${origin}/__banda/open?token=forged&path=/`)).status).toBe(401);

		await test.step('of a paused environment it says so and does not wake it; its owner can, teammates can’t', async () => {
			await t.snooze();
			await t.podGone();
			const paused = environment(bob, t.id);
			await expect.poll(paused.last).toMatchObject({ running: false, ports: [] });
			expect((await browser.get(`${origin}/`)).status()).toBe(503);
			await refused(t.as(bob).wake(), 'only the thread owner can do this');
			expect((await t.get()).status).toBe(Status.SUSPENDED);
			expect(paused.last()).toMatchObject({ running: false, ports: [] });
			paused.stop();
			await t.wake();
			await t.waitForStatus(Status.AWAITING_INPUT);
		});
		await browser.dispose();
	});
});

test('environment sizes are the operator’s settings: the configured limits land in the pod, the home size in its volume', async ({ as, startApi }) => {
	const api = await startApi({ SANDBOX_CPU: '3', SANDBOX_MEMORY: '3Gi', SANDBOX_SCRATCH: '2Gi', SANDBOX_HOME_SIZE: '2Gi' });
	const t = await as('alice', api).ready();
	const limits = await kube('get', 'pod', t.pod, '-o', 'jsonpath={.spec.containers[0].resources.limits}');
	expect(JSON.parse(limits)).toEqual({ cpu: '3', memory: '3Gi', 'ephemeral-storage': '2Gi' });
	expect(await kube('get', 'pvc', `home-${t.pod}`, '-o', 'jsonpath={.spec.resources.requests.storage}')).toBe('2Gi');
});
