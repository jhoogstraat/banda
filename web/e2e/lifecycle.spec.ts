// A thread from start to its first turn: checkout, setup, the agent's work, settings, failures.
import { SetupState } from '../src/lib/gen/banda/v1/banda_pb.js';
import { composer, DB, expect, pickRepo, refused, repo, sql, Status, test, type Thread } from './fixtures.ts';
import { builtin } from './profiles.ts';

const steps = async (t: Thread, id: string, state: SetupState) => (await t.of('setupStep')).filter((s) => s.id === id && s.state === state);

test('a first turn: the home page starts a sandbox, the agent’s work and reply stream in, and its environment has a terminal, the files and Banda’s tools', { tag: '@key' }, async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const page = await alice.page();
	await page.goto('/');
	await pickRepo(page);
	await page.getByPlaceholder('Describe the task.').fill('e2e: from the browser');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/t\/[a-z0-9]{26}$/);
	await expect(page.getByText('Created hello1.txt with claude-opus-5-6 · high')).toBeVisible({ timeout: 90_000 });
	const t = alice.thread(page.url().split('/t/')[1]);
	await t.waitForStatus(Status.AWAITING_INPUT);

	await test.step('the repository is checked out and has no setup of its own; the turn’s file is in the diff', async () => {
		expect(await steps(t, 'checkout', SetupState.DONE)).toHaveLength(1);
		expect(await steps(t, 'setup', SetupState.SKIPPED)).toHaveLength(1); // the plain repo has no .banda/setup.sh
		expect(await t.diff()).toContain('hello1.txt');
		expect(await t.get()).toMatchObject({ additions: 2, deletions: 0 });
	});

	await test.step('plans (the task tools) are stored as the whole list; a subagent’s tool calls carry their Agent call, its text is dropped', async () => {
		const calls = await t.of('toolCall');
		expect(calls.filter((c) => c.name.startsWith('Task')).map((c) => c.name)).toEqual(['TaskCreate', 'TaskCreate', 'TaskUpdate', 'TaskUpdate', 'TaskUpdate']);
		const plans = await t.of('planChanged');
		expect(plans).toHaveLength(5);
		expect(plans.at(-1)!.items.map((i) => `${i.status} ${i.content}`)).toEqual(['completed Look around', 'completed Write hello1.txt']);
		expect(calls.filter((c) => c.parentToolCallId === 'toolu_agent1').map((c) => c.name)).toEqual(['Bash']);
		expect((await t.of('agentText')).map((a) => a.text)).not.toContain('Two files.');
	});

	await test.step('the terminal runs commands', async () => {
		expect(await t.terminal('echo e2e-terminal-$((6*7))')).toContain('e2e-terminal-42');
	});

	await test.step('its files are listed; paths outside the checkout are refused', async () => {
		expect((await alice.threads.listFiles({ threadId: t.id })).paths).toContain('README');
		await refused(alice.threads.readFile({ threadId: t.id, path: '../.claude/.credentials.json' }), 'path escapes');
	});

	await test.step('the Banda MCP server is reachable from the sandbox', async () => {
		expect(await t.mcpRaw('{"jsonrpc":"2.0","id":1,"method":"tools/list"}')).toContain('read_thread');
	});

	await test.step('bob opens the thread and sees her next message and the agent’s reply live', async () => {
		const bobPage = await t.as(bob).open();
		await expect(bobPage.getByText('Created hello1.txt')).toBeVisible();
		await composer(page).fill('e2e: live for bob');
		await composer(page).press('Enter');
		await expect(bobPage.getByText('e2e: live for bob')).toBeVisible();
		await expect(bobPage.getByText('Created hello2.txt')).toBeVisible();
	});
});

test('the image has what upstream Node links', { tag: ['@key', '@kind'] }, async ({ as }) => {
	// Node from a repo's mise.toml links it on arm64: without it the thread's setup fails.
	expect(await (await as('alice').ready()).terminal('/sbin/ldconfig -p | grep -c libatomic.so.1')).toMatch(/^\s*[1-9]/m);
});

test('the owner switches model, effort and profile mid-turn: the turn finishes as it was, the next one runs on them and its message says so, the chat records only what changed', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.ready();
	await refused(t.update({ profile: 'manager' }), 'the profile must be');
	await t.send('keep going e2e-hold:settings');
	await t.holding('settings');
	await t.update({ model: 'claude-sonnet-5-6', effort: 'medium' });
	await t.update({ profile: 'business' });
	const info = await t.get();
	expect([info.model, info.effort, info.profile]).toEqual(['claude-sonnet-5-6', 'medium', 'business']);
	await t.turn(() => t.release('settings'));
	expect(await t.reply()).toBe('Created hello2.txt with claude-opus-5-6 · high');
	await t.say('and again');
	expect(await t.reply()).toBe(`Created hello3.txt with claude-sonnet-5-6 · medium · ${builtin('business')}`);
	expect((await t.of('message')).map((m) => m.modelSwitch)).toMatchObject([
		undefined,
		undefined,
		{ fromModel: 'claude-opus-5-6', fromEffort: 'high', toModel: 'claude-sonnet-5-6', toEffort: 'medium' }
	]);
	const changes = (await t.events()).filter((e) => e.kind.case === 'agentSettings');
	expect(changes.map((e) => [e.actor, e.kind.value])).toMatchObject([
		[alice.id, { model: 'claude-sonnet-5-6', effort: 'medium', profile: '' }],
		[alice.id, { model: '', effort: '', profile: 'business' }]
	]);
});

test('a failing .banda/setup.sh errors the thread with its redacted output; the runner stays up for the terminal', async ({ as }) => {
	const alice = as('alice');
	await alice.settings.setSecret({ name: 'E2E_SECRET', value: `e2e-secret-${Date.now()}` });
	const t = await alice.create({ repoUrl: repo('setup-fails'), prompt: 'e2e: never runs' });
	await t.waitForStatus(Status.ERRORED);
	const failed = await steps(t, 'setup', SetupState.FAILED);
	expect(failed).toHaveLength(1);
	expect(failed[0].output).toContain('setup sees [redacted]');
	expect((await t.of('statusChanged')).at(-1)?.reason).toMatch(/^Setup failed/);
	expect(await t.terminal('echo still-up')).toContain('still-up');
	expect((await t.get()).status).toBe(Status.ERRORED);
});

test('a .banda/setup.sh that leaves a background process running succeeds', async ({ as }) => {
	const t = await as('alice').ready({ repoUrl: repo('setup-bg'), prompt: 'e2e: setup in the background' });
	expect(await steps(t, 'setup', SetupState.DONE)).toHaveLength(1);
});

test('a bad base branch errors once, and the runner stays up for the terminal', async ({ as }) => {
	const t = await as('alice').create({ baseBranch: 'no-such-branch', prompt: 'e2e: bad base' });
	await t.waitForStatus(Status.ERRORED);
	expect(await t.terminal('echo still-up')).toContain('still-up'); // the runner serves on: it didn't exit to be restarted
	expect(await steps(t, 'checkout', SetupState.FAILED)).toHaveLength(1);
});

test('APIs starting together on a fresh database all come up: they apply the schema one at a time', async ({ startApi }) => {
	const db = `${DB}_${Date.now()}`;
	await sql(`CREATE DATABASE ${db} OWNER banda_api`);
	try {
		const url = process.env.DATABASE_URL!.replace(/\/[^/?]*(\?|$)/, `/${db}$1`);
		await Promise.all([1, 2, 3, 4].map(() => startApi({ DATABASE_URL: url }, { sharedDatabase: true })));
	} finally {
		await sql(`DROP DATABASE ${db} WITH (FORCE)`);
	}
});
