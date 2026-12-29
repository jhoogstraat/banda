// Permission modes: the agent asks (deploy/fake-claude's e2e-ask and e2e-plan), and what each answer does. Which
// answers are taken from whom is a table in internal/api (TestResolvePermission).
import { e2eCmd, expect, json, PermissionDecision, PermissionMode, refused, Status, test, type Thread } from './fixtures.ts';

const { ALLOW, ALLOW_ALWAYS, DENY, LOST } = PermissionDecision;
const OWNER = 'only the thread owner can do this';

/** How often the permitted command ran. */
const permitted = async (t: Thread) => {
	const r = await t.user.threads.readFile({ threadId: t.id, path: 'permitted.txt' }).catch(() => undefined);
	return (r?.content.match(/e2e-permitted/g) ?? []).length;
};
/** Answers a request and waits for the turn to end. */
const settle = async (t: Thread, ...answer: Parameters<Thread['answer']>) => {
	await t.answer(...answer);
	return t.waitForStatus(Status.AWAITING_INPUT);
};

test('ask mode: the command runs once the owner allows it, not when they deny it, and unasked once they always allow it; the request is redacted', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const secret = `e2e-secret-${Date.now()}`;
	await alice.settings.setSecret({ name: 'E2E_SECRET', value: secret });
	// B7: from its first tool on, with no second call to set the mode.
	const t = await alice.create({ prompt: 'e2e-ask first', permissionMode: PermissionMode.ASK });
	await t.waitFor('to ask for permission', (i) => i.permissionPending);
	expect((await t.get()).status).toBe(Status.WORKING);
	expect(await permitted(t)).toBe(0);

	await test.step('allowed once, by the owner only, and only once', async () => {
		const request = (await t.of('permissionRequested'))[0];
		expect(request.inputJson).toContain('[redacted]');
		await refused(t.as(bob).answer(request.id, ALLOW), OWNER);
		expect((await settle(t, request.id, ALLOW)).permissionPending).toBe(false);
		expect(await permitted(t)).toBe(1);
		await refused(t.answer(request.id, ALLOW), 'no longer pending');
	});

	await test.step('a denial reaches the agent with its reason, and the command does not run', async () => {
		await settle(t, await t.asks('e2e-ask deny'), DENY, { message: 'not now' });
		expect(await permitted(t)).toBe(1);
		expect((await t.of('toolResult')).filter((r) => r.isError).at(-1)?.output).toBe('not now');
	});

	await test.step('always allow: the next Bash call runs without asking', async () => {
		await settle(t, await t.asks('e2e-ask always'), ALLOW_ALWAYS);
		const asked = (await t.of('permissionRequested')).length;
		await t.say('e2e-ask again');
		expect(await permitted(t)).toBe(3);
		expect((await t.of('permissionRequested')).length).toBe(asked);
	});

	expect(json(await t.events())).not.toContain(secret);
});

test('trust: a teammate allows a call but can’t change it, the owner edits the command that runs; on a subscription the trust is off', async ({ as }) => {
	const [alice, bob] = [await as('alice').apiKey(), as('bob')];
	const t = await alice.ready({ permissionMode: PermissionMode.ASK });
	await t.update({ trusted: true });
	const edited = JSON.stringify({ command: 'echo e2e-edited >> permitted.txt', description: 'Append another line' });

	await test.step('a trusted teammate allows a call', async () => {
		await settle(t.as(bob), await t.asks('e2e-ask by bob'), ALLOW);
		expect(await permitted(t)).toBe(1);
	});

	await test.step('only the owner changes the command, to a JSON object; that is what runs', async () => {
		const id = await t.asks('e2e-ask edited');
		await refused(t.as(bob).answer(id, ALLOW, { updatedInputJson: edited }), OWNER);
		await refused(t.answer(id, ALLOW, { updatedInputJson: '"ls"' }), 'to a JSON object');
		await settle(t, id, ALLOW, { updatedInputJson: edited });
		expect((await alice.threads.readFile({ threadId: t.id, path: 'permitted.txt' })).content).toMatch(/^.*e2e-permitted.*\ne2e-edited\n$/);
		expect((await t.of('permissionResolved')).at(-1)?.updatedInputJson).toBe(edited);
	});

	await test.step('on a subscription the teammate can’t answer any more', async () => {
		await alice.subscription();
		const id = await t.asks('e2e-ask once');
		await refused(t.as(bob).answer(id, ALLOW), OWNER);
		await settle(t, id, ALLOW);
		expect(await permitted(t)).toBe(2);
	});
});

test('a per-call rule: Bash(touch:*) runs matching commands without asking, others ask; listed on the thread, and removed it asks again', async ({ as }) => {
	const t = await as('alice').ready({ permissionMode: PermissionMode.ASK });
	const rule = 'Bash(touch:*)';
	const first = await t.asks(`e2e-ask ${e2eCmd('touch one.txt')}`);
	await refused(t.answer(first, ALLOW_ALWAYS, { rule: 'Bash(touch; rm:*)' }), 'a rule is');
	await settle(t, first, ALLOW_ALWAYS, { rule });
	expect((await t.get()).allowedTools).toEqual([rule]);
	expect((await t.of('permissionResolved')).at(-1)?.rule).toBe(rule);

	const asked = (await t.of('permissionRequested')).length;
	await t.say(`e2e-ask ${e2eCmd('touch two.txt')}`);
	expect((await t.of('permissionRequested')).length).toBe(asked);
	await settle(t, await t.asks(`e2e-ask ${e2eCmd('touch three.txt && touch four.txt')}`), DENY); // operators: asks

	await t.user.threads.permissionRevoke({ threadId: t.id, rule });
	expect((await t.get()).allowedTools).toEqual([]);
	expect((await t.of('permissionRevoked')).map((r) => r.rule)).toEqual([rule]);
	await settle(t, await t.asks(`e2e-ask ${e2eCmd('touch five.txt')}`), ALLOW);
});

test('plan mode: the agent enters it itself, only the owner approves the plan, which switches the agent to accept edits; a request lost with its environment is marked so', async ({ as }) => {
	const bob = as('bob');
	const t = await as('alice').ready();
	const ACCEPT = { mode: PermissionMode.ACCEPT_EDITS };

	await test.step('the agent entering plan mode (EnterPlanMode) switches the thread to plan, as the agent', async () => {
		await t.say('e2e-enter-plan');
		expect((await t.get()).permissionMode).toBe(PermissionMode.PLAN);
		const changed = (await t.events()).filter((e) => e.kind.case === 'permissionModeChanged');
		expect(changed.map((e) => [e.actor, e.kind.value])).toMatchObject([['agent', { mode: PermissionMode.PLAN }]]);
	});

	await test.step('the plan needs its owner, and a mode to work in; approved, the agent works in it', async () => {
		const id = await t.asks('e2e-plan'); // the runner keeps the CLI in plan mode
		await refused(t.as(bob).answer(id, ALLOW, ACCEPT), OWNER);
		await refused(t.answer(id, ALLOW), 'needs the mode to work in');
		await settle(t, id, ALLOW, ACCEPT);
		expect((await t.get()).permissionMode).toBe(PermissionMode.ACCEPT_EDITS);
		await t.say('e2e-plan again');
		expect(await t.reply()).toContain('Not in plan mode (acceptEdits)');
	});

	await test.step('a request pending when the environment restarts is marked lost', async () => {
		await t.update({ permissionMode: PermissionMode.PLAN });
		await t.asks('e2e-plan lost');
		await t.deletePod();
		await t.waitForEvent((e) => e.kind.case === 'permissionResolved' && e.kind.value.decision === LOST, 'the lost request', 120_000);
		expect((await t.of('permissionResolved')).filter((r) => r.decision === LOST)).toHaveLength(1);
		expect((await t.get()).permissionPending).toBe(false);
	});
});

test('a question (AskUserQuestion) asks even in bypass mode: teammates vote, only the owner answers, and the agent gets the answers', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const answers = { 'Which database?': 'SQLite', 'Which extras?': 'Cache, Search' };
	const t = await alice.ready();
	const id = await t.asks('e2e-question');
	expect((await t.of('permissionRequested')).at(-1)?.toolName).toBe('AskUserQuestion');
	expect((await alice.threads.listThreads({ ownerId: alice.id })).threads.find((i) => i.id === t.id)?.activity?.text).toBe('asks: Which database?');
	const vote = (answers: Record<string, string>) => bob.threads.permissionVote({ threadId: t.id, requestId: id, answers });
	await vote({ 'Which database?': 'Postgres' });
	expect((await t.of('permissionVoted')).at(-1)?.answers).toEqual({ 'Which database?': 'Postgres' });
	await refused(t.as(bob).answer(id, ALLOW, { answers }), OWNER);
	await refused(t.answer(id, ALLOW), 'answered with allow and the answers');
	await refused(t.answer(id, ALLOW_ALWAYS, { answers }), 'answered with allow and the answers');
	await settle(t, id, ALLOW, { answers });
	expect(await t.reply()).toBe(`Answers: ${JSON.stringify(answers)}`);
	expect((await t.of('permissionResolved')).at(-1)?.answers).toEqual(answers);
	await refused(vote(answers), 'no longer pending');
});

test('B16: a mode change is in the chat and reaches a teammate’s open thread live; a race’s tries start in the mode asked for', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.seed();
	const page = await t.as(bob).open();
	await expect(page.getByText('Bypass permissions')).toBeVisible();
	await t.update({ permissionMode: PermissionMode.ASK });
	await expect(page.getByText(`${alice.id} switched to Ask before edits and commands`)).toBeVisible({ timeout: 5000 });
	await expect(page.getByText('Ask before edits and commands', { exact: true })).toBeVisible();
	await t.update({ permissionMode: PermissionMode.ASK }); // no change, no line
	expect((await t.of('permissionModeChanged')).map((c) => c.mode)).toEqual([PermissionMode.ASK]);

	const tries = await alice.race([{}, {}], { permissionMode: PermissionMode.PLAN });
	for (const r of tries) expect((await r.get()).permissionMode).toBe(PermissionMode.PLAN);
});
