// Handing a thread to a teammate (HandoffOffer); handoff.spec.ts is the Specification agent's handoff to an Engineer.
// Handing a thread to a teammate: the offer and briefing, accepting (the environment restarts as theirs),
// declining, cancelling, and who may do what.
import { expect, getPod, mcpDirective, refused, Status, test, userHash, type User } from './fixtures.ts';

/** A teammate who has signed in once, so others can hand them threads. */
const teammate = async (u: User) => (await u.users.me({}), u);

/** The threads under Mentioned in someone's sidebar now. */
const mentioned = async (u: User) => {
	for await (const r of u.threads.inboxWatch({}, { signal: AbortSignal.timeout(10_000) })) return r.mentioned.map((t) => t.id);
	throw new Error('InboxWatch ended without a snapshot');
};

test('accepting a handoff makes the thread the teammate’s: the next turns run with their Claude volume and secrets, in a session that gets the conversation and the briefing', async ({ as }) => {
	const [alice, bob] = [await teammate(as('alice')), await teammate(as('bob'))];
	const secret = `e2e-bob-${Date.now()}`;
	await bob.settings.setSecret({ name: 'E2E_SECRET', value: secret });
	const t = await alice.ready({ prompt: 'e2e: build the thing' });

	await test.step('the offer asks the idle agent for a briefing, as alice’s turn; bob sees the thread under Mentioned', async () => {
		// The note reaches the briefing prompt: the fake holds that turn, and later echoes bob’s first prompt.
		await t.offer(bob, 'tests are next e2e-hold:brief e2e-echo');
		expect((await t.get()).handoffTo).toBe(bob.id);
		expect(await mentioned(bob)).toContain(t.id);
		const offered = (await t.of('handoffOffered'))[0];
		expect([offered.toUserId, offered.noBriefing]).toEqual([bob.id, '']);
	});

	await test.step('bob can’t accept while the briefing is being written', async () => {
		await t.waitForStatus(Status.WORKING);
		await refused(t.as(bob).takeOver(), /working/);
		await t.turn(() => t.release('brief'));
		expect((await t.prompts()).at(-1)).toContain(`is handing this thread over to ${bob.id}`);
	});

	await test.step('accepting restarts the environment as bob’s, with a fresh session that gets the conversation and the briefing', async () => {
		const bt = t.as(bob);
		const info = await bt.turn(() => bt.takeOver());
		expect([info.ownerId, info.handoffTo]).toEqual([bob.id, '']);
		const first = (await bt.prompts()).at(-1)!;
		expect(first).toContain(`${alice.id} handed it over to ${bob.id}`);
		expect(first).toContain(`${alice.id}: e2e: build the thing`);
		expect(first).toMatch(new RegExp(`Your briefing for ${bob.id}, written before the handover:\\n\\nReceived: ${alice.id} is handing`));
		const resolved = await t.events().then((es) => es.find((e) => e.kind.case === 'handoffResolved')!);
		expect([resolved.actor, resolved.kind.value]).toMatchObject([bob.id, { accepted: true }]);
	});

	await test.step('the pod mounts bob’s Claude volume and secrets, not alice’s', async () => {
		const spec = (await getPod(t.pod)).spec;
		expect(spec.volumes.find((v: { name: string }) => v.name === 'claude').persistentVolumeClaim.claimName).toBe(`claude-${userHash(bob.id)}`);
		const from = spec.containers[0].envFrom.map((e: { secretRef: { name: string } }) => e.secretRef.name);
		expect(from).toContain(`banda-env-${userHash(bob.id)}`);
		expect(from).not.toContain(`banda-env-${userHash(alice.id)}`);
		const env = spec.containers[0].env as { name: string; value?: string }[];
		expect(env.find((e) => e.name === 'BANDA_SESSION_KEY')?.value).toBe('/handoff-1'); // a new Claude Code session
		expect(env.find((e) => e.name === 'BANDA_GIT_NAME')?.value).toBe(bob.id); // commits are bob's now (dev auth: name = id)
		expect(await t.as(bob).terminal('echo secret-$E2E_SECRET')).toContain(`secret-${secret}`);
		await refused(alice.terminal((signal) => alice.threads.openTerminal({ target: { kind: { case: 'threadId', value: t.id } }, cols: 80, rows: 24, command: 'true' }, { signal })), 'only the thread owner can do this');
	});

	await test.step('the thread moves to bob’s list; his posts start turns, alice’s are chat', async () => {
		expect((await alice.threads.listThreads({})).threads.map((x) => x.id)).not.toContain(t.id);
		expect((await bob.threads.listThreads({})).threads.map((x) => x.id)).toContain(t.id);
		expect(await mentioned(bob)).not.toContain(t.id);
		await t.as(bob).say('keep going');
		await refused(t.offer(alice), /only the thread owner/);
	});
});

test('a handoff can be declined by the recipient and cancelled by the owner; nobody else hands off, accepts or withdraws', async ({ as }) => {
	const [alice, bob, carol] = [as('alice'), await teammate(as('bob')), await teammate(as('carol'))];
	const t = await alice.ready();
	await t.snooze();
	await t.waitForStatus(Status.SUSPENDED);

	await refused(t.as(bob).offer(bob), 'only the thread owner can do this');
	await refused(t.offer({ id: 'nobody-e2e' }), 'no such teammate');
	await t.offer(bob);
	expect((await t.of('handoffOffered')).at(-1)!.noBriefing).toBe('the environment is paused');
	expect((await t.get()).status).toBe(Status.SUSPENDED); // no briefing, and it stays asleep
	await refused(t.offer(carol), 'one at a time');
	await refused(t.as(carol).takeOver(), 'permission_denied');
	await refused(t.as(carol).decline(), 'permission_denied');

	await t.as(bob).decline();
	expect((await t.get()).handoffTo).toBe('');
	await refused(t.as(bob).takeOver(), 'no handoff is waiting');
	expect(await mentioned(bob)).not.toContain(t.id);

	await t.offer(carol);
	await t.decline();
	const resolved = (await t.events()).filter((e) => e.kind.case === 'handoffResolved');
	expect(resolved.map((e) => [e.actor, e.kind.value])).toMatchObject([
		[bob.id, { accepted: false }],
		[alice.id, { accepted: false }]
	]);
	const info = await t.get();
	expect([info.ownerId, info.handoffTo, info.status]).toEqual([alice.id, '', Status.SUSPENDED]);
});

test('in the browser: alice hands off from the header, bob accepts from the card in the chat', async ({ as }) => {
	const [alice, bob] = [as('alice'), await teammate(as('bob'))];
	const t = await alice.ready({ prompt: 'e2e: hand me over' });

	const page = await t.open();
	const menu = (p: typeof page) => p.getByRole('button', { name: 'More actions' }).click().then(() => p.getByRole('menuitem', { name: 'Hand off to a teammate' }));
	await (await menu(page)).click();
	await page.getByRole('combobox', { name: 'Teammate' }).selectOption(bob.id);
	await page.getByRole('textbox', { name: 'Note' }).fill('over to you');
	await page.getByRole('button', { name: 'Hand off', exact: true }).click();
	const card = page.getByRole('group', { name: `Handoff to ${bob.id}` });
	await expect(card.getByText('over to you')).toBeVisible();
	await expect(card.getByText(`Waiting for ${bob.id} to accept`)).toBeVisible();
	await expect(await menu(page)).toHaveCount(0);
	await page.keyboard.press('Escape');

	const bobs = await bob.page();
	await bobs.goto('/');
	await bobs.getByRole('region', { name: 'Mentioned' }).getByRole('link', { name: /e2e: hand me over/ }).click();
	const accept = bobs.getByRole('group', { name: `Handoff to ${bob.id}` }).getByRole('button', { name: 'Accept' });
	await t.waitForStatus(Status.AWAITING_INPUT); // the briefing is written
	await accept.click();
	await expect(card.getByText(`${bob.id} accepted`)).toBeVisible();
	await t.as(bob).waitFor('to be bob’s and idle', (x) => x.ownerId === bob.id && x.status === Status.AWAITING_INPUT);
	await expect(await menu(bobs)).toBeVisible();
});

test('an agent offers its own thread through MCP (handoff_thread): the same card, by the agent, with its briefing; the teammate still accepts and the new session gets the briefing', async ({ as }) => {
	const [alice, bob] = [await teammate(as('alice')), await teammate(as('bob'))];
	const briefing = 'Done: the file. Next: tests. e2e-echo';
	const t = await alice.ready({ prompt: mcpDirective('handoff_thread', { to: bob.id, briefing }) }); // its turn wrote no other briefing
	expect(await t.reply()).toBe(`MCP handoff_thread: Offered this thread to ${bob.id}; they still have to accept it.`);
	const offers = (await t.events()).filter((e) => e.kind.case === 'handoffOffered');
	expect(offers.map((e) => [e.actor, e.kind.value])).toMatchObject([[`agent:${t.id}`, { toUserId: bob.id, note: briefing, noBriefing: '' }]]);
	expect((await t.get()).ownerId).toBe(alice.id);
	expect(await mentioned(bob)).toContain(t.id);
	expect(await t.mcp('handoff_thread', { to: 'nobody-e2e', briefing })).toContain('no such teammate');

	const bt = t.as(bob);
	await bt.turn(() => bt.takeOver());
	expect((await bt.get()).ownerId).toBe(bob.id);
	expect((await bt.prompts()).at(-1)).toContain(`Your briefing for ${bob.id}, written before the handover:\n\n${briefing}`);
});

test('a handoff to a teammate on a subscription withdraws the waiting turn requests: only they run the agent now', async ({ as }) => {
	const [alice, bob, carol] = [await teammate(await as('alice').apiKey()), await teammate(as('bob')), as('carol')];
	const t = await alice.ready();
	await t.as(carol).send('@agent e2e: from carol');
	await t.waitFor('a turn request', (i) => i.turnRequests === 1);
	await t.turn(() => t.offer(bob));
	await t.as(bob).takeOver();
	const info = await t.get();
	expect([info.ownerId, info.turnRequests, info.teammateTurns]).toEqual([bob.id, 0, false]);
	expect((await t.of('turnRequestResolved')).at(-1)?.note).toContain('Fork to run it on yours');
});
