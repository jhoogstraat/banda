// Forks and races: threads started from another one, or together.
import { SetupState } from '../src/lib/gen/banda/v1/banda_pb.js';
import { expect, refused, repo, Status, test } from './fixtures.ts';

test('a teammate forks a thread with commits: the fork is theirs, starts from the source’s changes on another model, and both link each other', async ({ as }) => {
	const bob = as('bob');
	const src = await as('alice').ready();
	expect(await src.terminal('git add -A && git commit -qm e2e-commit && echo e2e-committed')).toContain('e2e-committed');
	const fork = await src.as(bob).fork({ prompt: 'e2e: carry on', tries: [{ model: 'claude-haiku-5-5' }] });
	const info = await fork.get();
	expect(info).toMatchObject({ ownerId: bob.id, forkedFrom: { threadId: src.id, turn: 1, title: (await src.get()).title } });
	await fork.waitForStatus(Status.AWAITING_INPUT);
	expect((await fork.of('setupStep')).filter((s) => s.id === 'fork' && s.state === SetupState.DONE)).toHaveLength(1);
	expect(await fork.diff()).toContain('hello1.txt'); // the source's commit
	expect(await fork.reply()).toContain('with claude-haiku-5-5');
	expect((await src.of('forkNote')).filter((n) => n.threadId === fork.id)).toHaveLength(1);
});

test('a race of 2 runs both tries on their models; compare shows them, and what each turn cost; picking one settles and pauses the other and notes it in both', { tag: '@key' }, async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const [a, b] = await alice.race([{}, { model: 'claude-sonnet-5-6' }]);
	await a.waitForStatus(Status.AWAITING_INPUT);
	expect(await a.reply()).toContain('with claude-opus-5-6');
	await b.waitForStatus(Status.AWAITING_INPUT);
	expect(await b.reply()).toContain('with claude-sonnet-5-6');
	await test.step('claude reports its session’s total: each turn shows its own cost, also after a resume, and a try costs what its turns did', async () => {
		await a.say('e2e-cost:0.02');
		await a.snooze();
		await a.podGone();
		await a.say('e2e-cost:0.03');
		expect((await a.of('turnEnded')).map((e) => e.costUsd.toFixed(2))).toEqual(['0.01', '0.02', '0.03']);
	});
	const { entries } = await alice.threads.raceCompare({ raceId: (await a.get()).raceId });
	expect(entries.map((e) => [e.thread?.id, e.turns, e.costUsd.toFixed(2)])).toEqual([[a.id, 3, '0.06'], [b.id, 1, '0.01']]);
	for (const e of entries) expect(e.diff).toContain('hello1.txt');
	await refused(bob.threads.racePick({ threadId: a.id }), 'only the thread owner can do this');
	await alice.threads.racePick({ threadId: a.id });
	const other = await b.get();
	expect([other.settled, other.status]).toEqual([true, Status.SUSPENDED]);
	expect((await a.get()).settled).toBe(false);
	for (const t of [a, b]) expect((await t.of('forkNote')).filter((n) => n.picked && n.threadId === a.id)).toHaveLength(1);
});

test('a review sent from compare reaches the teammate it mentions', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const { threads } = await alice.threads.createThreads({ repoUrl: repo(), baseBranch: 'main', prompt: 'e2e: race', tries: [{}, {}] });
	const [a, b] = threads.map((t) => alice.thread(t.id));
	await Promise.all([a.waitForStatus(Status.AWAITING_INPUT), b.waitForStatus(Status.AWAITING_INPUT)]);
	await bob.users.me({}); // signed in once: the page knows them
	const inbox = bob.inbox();
	const page = await alice.page();
	await page.goto(`/compare?race=${threads[0].raceId}`);
	await page.locator('[data-file="hello1.txt"]').first().getByRole('button', { name: 'Comment on line 1' }).click();
	await page.getByPlaceholder('Comment on this line').fill(`@${bob.id} e2e: what do you think?`);
	await page.getByRole('button', { name: 'Add to review' }).click();
	const ask = page.getByRole('checkbox', { name: 'Ask @agent' }).first();
	if (await ask.isChecked()) await ask.uncheck();
	await page.getByRole('button', { name: 'Send review' }).first().click();
	await inbox.until((m) => m.threads.some((t) => t.id === a.id), 'the mention in bob’s inbox');
	inbox.stop();
});
