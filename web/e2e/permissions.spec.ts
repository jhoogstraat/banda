// Permission modes: the agent asks (deploy/fake-claude's e2e-ask and e2e-plan), and who may answer.
import { e2eCmd, expect, json, PermissionDecision, PermissionMode, refused, repo, Status, test, type Thread, type User } from './fixtures.ts';

/** A thread in the given permission mode, after its first turn. */
async function threadIn(owner: User, mode: PermissionMode) {
	const t = await owner.ready({ prompt: 'e2e: permissions' });
	await t.update({ permissionMode: mode });
	return t;
}

/** How often the permitted command ran. */
const permitted = async (t: Thread) => {
	const r = await t.user.threads.readFile({ threadId: t.id, path: 'permitted.txt' }).catch(() => undefined);
	return (r?.content.match(/e2e-permitted/g) ?? []).length;
};

test('ask mode: the agent waits for the owner’s answer (the thread shows it pending), then runs the command', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.ready({ prompt: 'e2e: permissions' });
	await refused(t.as(bob).update({ permissionMode: PermissionMode.ASK }), 'only the thread owner can do this');
	await t.update({ permissionMode: PermissionMode.ASK });
	expect((await t.get()).permissionMode).toBe(PermissionMode.ASK);
	const id = await t.asks('e2e-ask once');
	expect((await t.get()).status).toBe(Status.WORKING);
	await refused(t.as(bob).answer(id, PermissionDecision.ALLOW), 'only the thread owner can do this'); // not trusted
	await t.answer(id, PermissionDecision.ALLOW);
	const info = await t.waitForStatus(Status.AWAITING_INPUT);
	expect(await permitted(t)).toBe(1);
	expect(info.permissionPending).toBe(false);
	await refused(t.answer(id, PermissionDecision.ALLOW), 'no longer pending');
});

test('permission requests are redacted', async ({ as }) => {
	const alice = as('alice');
	const secret = `e2e-secret-${Date.now()}`;
	await alice.settings.setSecret({ name: 'E2E_SECRET', value: secret });
	const t = await threadIn(alice, PermissionMode.ASK);
	const id = await t.asks('e2e-ask once');
	expect((await t.of('permissionRequested')).at(-1)?.inputJson).toContain('[redacted]');
	await t.answer(id, PermissionDecision.ALLOW);
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect(json(await t.events())).not.toContain(secret);
});

test('a denial reaches the agent with its reason, and the command does not run', async ({ as }) => {
	const alice = as('alice');
	const t = await threadIn(alice, PermissionMode.ASK);
	const id = await t.asks('e2e-ask deny');
	await t.answer(id, PermissionDecision.DENY, { message: 'not now' });
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect(await permitted(t)).toBe(0);
	expect((await t.of('toolResult')).filter((r) => r.isError).at(-1)?.output).toBe('not now');
});

test('teammates answer in a trusted thread', async ({ as }) => {
	const [alice, bob] = [await as('alice').apiKey(), as('bob')];
	const t = await threadIn(alice, PermissionMode.ASK);
	await t.update({ trusted: true });
	const id = await t.asks('e2e-ask by bob');
	await t.as(bob).answer(id, PermissionDecision.ALLOW);
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect(await permitted(t)).toBe(1);
});

test('on a subscription a teammate can’t answer a permission prompt, also in a thread trusted while on an API key', async ({ as }) => {
	const [alice, bob] = [await as('alice').apiKey(), as('bob')];
	const t = await threadIn(alice, PermissionMode.ASK);
	await t.update({ trusted: true });
	await alice.subscription();
	const id = await t.asks('e2e-ask once');
	await refused(t.as(bob).answer(id, PermissionDecision.ALLOW), 'only the thread owner can do this');
	await t.answer(id, PermissionDecision.ALLOW);
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect(await permitted(t)).toBe(1);
});

test('always allow: the next Bash call runs without asking', async ({ as }) => {
	const alice = as('alice');
	const t = await threadIn(alice, PermissionMode.ASK);
	await t.answer(await t.asks('e2e-ask always'), PermissionDecision.ALLOW_ALWAYS);
	await t.waitForStatus(Status.AWAITING_INPUT);
	const asked = (await t.of('permissionRequested')).length;
	await t.say('e2e-ask again');
	expect(await permitted(t)).toBe(2);
	expect((await t.of('permissionRequested')).length).toBe(asked);
});

test('plan mode: only the owner approves the plan, which switches the agent to accept edits', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await threadIn(alice, PermissionMode.PLAN);
	const id = await t.asks('e2e-plan');
	await refused(t.as(bob).answer(id, PermissionDecision.ALLOW, { mode: PermissionMode.ACCEPT_EDITS }), 'only the thread owner can do this');
	await refused(t.answer(id, PermissionDecision.ALLOW), 'needs the mode to work in'); // a plan needs a mode to work in
	await t.answer(id, PermissionDecision.ALLOW, { mode: PermissionMode.ACCEPT_EDITS });
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect((await t.get()).permissionMode).toBe(PermissionMode.ACCEPT_EDITS);
	await t.say('e2e-plan again');
	expect(await t.reply()).toContain('Not in plan mode (acceptEdits)');
});

test('a request pending when the environment restarts is marked lost', async ({ as }) => {
	const alice = as('alice');
	const t = await threadIn(alice, PermissionMode.PLAN);
	await t.asks('e2e-plan lost');
	await t.deletePod();
	await t.waitForEvent((e) => e.kind.case === 'permissionResolved' && e.kind.value.decision === PermissionDecision.LOST, 'the lost request', 120_000);
	expect((await t.of('permissionResolved')).filter((r) => r.decision === PermissionDecision.LOST)).toHaveLength(1);
	expect((await t.get()).permissionPending).toBe(false);
});

test('B7: a thread or race created in ask mode asks before its first tool runs, with no second call', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.create({ prompt: 'e2e-ask first', permissionMode: PermissionMode.ASK });
	expect((await t.get()).permissionMode).toBe(PermissionMode.ASK);
	await t.waitFor('to ask for permission', (i) => i.permissionPending);
	expect(await permitted(t)).toBe(0);
	const { threads } = await alice.threads.createThreads({ repoUrl: repo(), baseBranch: 'main', prompt: 'e2e: race', permissionMode: PermissionMode.PLAN, tries: [{}, {}] });
	expect(threads.map((r) => r.permissionMode)).toEqual([PermissionMode.PLAN, PermissionMode.PLAN]);
});

test('B16: a mode change is in the chat and reaches a teammate’s open thread live', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.create();
	const page = await t.as(bob).open();
	await expect(page.getByText('Bypass permissions')).toBeVisible();
	await t.update({ permissionMode: PermissionMode.ASK });
	await expect(page.getByText(`${alice.id} switched to Ask before edits and commands`)).toBeVisible({ timeout: 5000 });
	await expect(page.getByText('Ask before edits and commands', { exact: true })).toBeVisible();
	await t.update({ permissionMode: PermissionMode.ASK }); // no change, no line
	expect((await t.of('permissionModeChanged')).map((c) => c.mode)).toEqual([PermissionMode.ASK]);
});

const questions = { 'Which database?': 'SQLite', 'Which extras?': 'Cache, Search' };

test('a question (AskUserQuestion) asks even in bypass mode: teammates vote, only the owner answers, and the agent gets the answers', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.ready();
	const id = await t.asks('e2e-question');
	expect((await t.of('permissionRequested')).at(-1)?.toolName).toBe('AskUserQuestion');
	expect((await alice.threads.listThreads({ ownerId: alice.id })).threads.find((i) => i.id === t.id)?.activity?.text).toBe('asks: Which database?');
	await bob.threads.permissionVote({ threadId: t.id, requestId: id, answers: { 'Which database?': 'Postgres' } });
	expect((await t.of('permissionVoted')).at(-1)?.answers).toEqual({ 'Which database?': 'Postgres' });
	await refused(t.as(bob).answer(id, PermissionDecision.ALLOW), 'only the thread owner can do this'); // not trusted
	await refused(t.answer(id, PermissionDecision.ALLOW), 'answered with allow and the answers'); // no answers
	await refused(t.answer(id, PermissionDecision.ALLOW_ALWAYS, { answers: questions }), 'answered with allow and the answers');
	await t.answer(id, PermissionDecision.ALLOW, { answers: questions });
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect(await t.reply()).toBe(`Answers: ${JSON.stringify(questions)}`);
	expect((await t.of('permissionResolved')).at(-1)?.answers).toEqual(questions);
	await refused(bob.threads.permissionVote({ threadId: t.id, requestId: id, answers: questions }), 'no longer pending');
});

test('edit before allowing: the owner changes the command that runs; a trusted teammate may allow but not change it', async ({ as }) => {
	const [alice, bob] = [await as('alice').apiKey(), as('bob')];
	const t = await threadIn(alice, PermissionMode.ASK);
	await t.update({ trusted: true });
	const id = await t.asks('e2e-ask edited');
	const edited = JSON.stringify({ command: 'echo e2e-edited >> permitted.txt', description: 'Append another line' });
	await refused(t.as(bob).answer(id, PermissionDecision.ALLOW, { updatedInputJson: edited }), 'only the thread owner can do this');
	await refused(t.answer(id, PermissionDecision.ALLOW, { updatedInputJson: '"ls"' }), 'to a JSON object');
	await t.answer(id, PermissionDecision.ALLOW, { updatedInputJson: edited });
	await t.waitForStatus(Status.AWAITING_INPUT);
	const file = await alice.threads.readFile({ threadId: t.id, path: 'permitted.txt' });
	expect(file.content).toBe('e2e-edited\n');
	expect((await t.of('permissionResolved')).at(-1)?.updatedInputJson).toBe(edited);
});

test('a per-call rule: Bash(touch:*) runs matching commands without asking, others ask; listed on the thread, and removed it asks again', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await threadIn(alice, PermissionMode.ASK);
	const first = await t.asks(`e2e-ask ${e2eCmd('touch one.txt')}`);
	await refused(t.answer(first, PermissionDecision.ALLOW_ALWAYS, { rule: 'Bash(touch; rm:*)' }), 'a rule is');
	await t.answer(first, PermissionDecision.ALLOW_ALWAYS, { rule: 'Bash(touch:*)' });
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect((await t.get()).allowedTools).toEqual(['Bash(touch:*)']);
	expect((await t.of('permissionResolved')).at(-1)?.rule).toBe('Bash(touch:*)');

	const asked = (await t.of('permissionRequested')).length;
	await t.say(`e2e-ask ${e2eCmd('touch two.txt')}`);
	expect((await t.of('permissionRequested')).length).toBe(asked);
	await t.answer(await t.asks(`e2e-ask ${e2eCmd('touch three.txt && touch four.txt')}`), PermissionDecision.DENY); // operators: asks
	await t.waitForStatus(Status.AWAITING_INPUT);

	await refused(bob.threads.permissionRevoke({ threadId: t.id, rule: 'Bash(touch:*)' }), 'only the thread owner can do this');
	await alice.threads.permissionRevoke({ threadId: t.id, rule: 'Bash(touch:*)' });
	expect((await t.get()).allowedTools).toEqual([]);
	expect((await t.of('permissionRevoked')).map((r) => r.rule)).toEqual(['Bash(touch:*)']);
	await t.answer(await t.asks(`e2e-ask ${e2eCmd('touch five.txt')}`), PermissionDecision.ALLOW);
	await t.waitForStatus(Status.AWAITING_INPUT);
});

test('the agent entering plan mode itself (EnterPlanMode) switches the thread to plan, as the agent', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.ready();
	await t.say('e2e-enter-plan');
	expect((await t.get()).permissionMode).toBe(PermissionMode.PLAN);
	const changed = (await t.events()).filter((e) => e.kind.case === 'permissionModeChanged');
	expect(changed.map((e) => [e.actor, (e.kind.value as { mode: PermissionMode }).mode])).toEqual([['agent', PermissionMode.PLAN]]);
	await t.answer(await t.asks('e2e-plan'), PermissionDecision.ALLOW, { mode: PermissionMode.ACCEPT_EDITS }); // the runner keeps the CLI in plan mode
	await t.waitForStatus(Status.AWAITING_INPUT);
	expect((await t.get()).permissionMode).toBe(PermissionMode.ACCEPT_EDITS);
});
