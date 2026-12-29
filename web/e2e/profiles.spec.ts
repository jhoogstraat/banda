// Agent profiles: the text appended to the agent's system prompt, chosen per thread (the owner's default from
// Settings unless named), switched mid-thread by the owner, replaced by a repo's .banda/profiles/<name>.md.
// The fake agent names the first line of the profile text it was started with in its reply.
import type { Page } from '@playwright/test';
import { expect, menu, pickRepo, refused, repo, Status, test, Thread } from './fixtures.ts';
import { builtin } from './profiles.ts';

test('a thread runs with the profile it was created with, else its owner’s default from Settings; unknown ones are refused, by name or by race', async ({ as }) => {
	const alice = as('alice');
	const profile = async (u = alice) => (await u.settings.getSettings({})).threadDefaults?.profile;
	const unknown = 'the profile must be';
	await refused(alice.create({ profile: 'manager' }), unknown);
	await refused(alice.race([{}, {}], { profile: 'manager' }), unknown);
	await refused(alice.defaults({ profile: 'manager' }), unknown);
	expect(await profile()).toBe('engineer'); // which adds nothing: lifecycle.spec.ts
	await alice.defaults({ profile: 'devops' });
	expect([await profile(), await profile(as('bob'))]).toEqual(['devops', 'engineer']);
	for (const [named, runs] of [['spec', 'spec'], [undefined, 'devops']] as const) {
		const t = await alice.ready({ profile: named });
		expect((await t.get()).profile).toBe(runs);
		expect(await t.reply()).toBe(`Created hello1.txt with claude-opus-5-6 · high · ${builtin(runs)}`);
	}
});

test('a repo’s .banda/profiles/<name>.md replaces that built-in’s text, and only that one', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.ready({ repoUrl: repo('profiles'), profile: 'spec' });
	expect(await t.reply()).toContain('· Spec as the e2e repo wants it');
	await t.update({ profile: 'devops' });
	await t.say('and again');
	expect(await t.reply()).toContain(`· ${builtin('devops')}`);
});

test('sub-threads (people’s and agents’), forks and races keep the profile; read_thread shows it', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const parent = await alice.ready({ profile: 'spec' });
	const profile = async (t: Thread) => (await t.get()).profile;
	expect(await profile(await parent.as(bob).spawn())).toBe('spec');
	await refused(parent.as(bob).spawn({ profile: 'nobody' }), 'the profile must be');
	const child = await parent.spawns();
	expect(await profile(child)).toBe('spec');
	expect(await profile(await parent.spawns({ profile: 'engineer' }))).toBe('engineer');
	expect(await parent.mcp('read_thread', { thread_id: child.id })).toContain('profile: spec');
	expect(await profile(await parent.as(bob).fork())).toBe('spec');
	for (const t of await bob.race([{}, {}], { profile: 'business' })) expect(await profile(t)).toBe('business');
});

/** The Profile chip of the page's composer. */
const chip = (page: Page, label: string) => page.getByRole('button', { name: `Profile: ${label}` });

test('browser: the new-thread composer’s Profile chip starts at the default from Settings; in a thread the owner switches it and teammates see it', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const page = await alice.page();
	await page.goto('/settings');
	await page.getByRole('radio', { name: /^Specification/ }).check();
	await expect.poll(async () => (await alice.settings.getSettings({})).threadDefaults?.profile).toBe('spec');

	await page.goto('/');
	await page.getByRole('button', { name: 'Options' }).click();
	await expect(chip(page, 'Specification')).toBeVisible();
	await page.keyboard.press('Escape');
	await pickRepo(page);
	await page.getByRole('button', { name: 'Options' }).click();
	await chip(page, 'Specification').click();
	await page.getByRole('menuitemradio', { name: 'Business' }).click();
	await page.keyboard.press('Escape');
	await page.getByPlaceholder('Describe the task.').fill('e2e: a business thread');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/t\//);
	const t = alice.thread(page.url().split('/t/')[1]);
	expect((await t.get()).profile).toBe('business');
	await t.waitForStatus(Status.AWAITING_INPUT);

	await chip(page, 'Business').click();
	await page.getByRole('menuitemradio', { name: 'DevOps' }).click();
	await expect(page.getByText(`${alice.id} switched to DevOps`)).toBeVisible();
	expect((await t.get()).profile).toBe('devops');

	const bobPage = await t.as(bob).open();
	await expect(bobPage.getByText(`${alice.id} switched to DevOps`)).toBeVisible();
	await expect(bobPage.getByText('DevOps', { exact: true })).toBeVisible();
	await expect(chip(bobPage, 'DevOps')).toHaveCount(0);
});

test('browser: the spawn dialog’s Profile chip starts at the parent’s and picks the sub-thread’s', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const parent = await alice.seed({ profile: 'spec' });
	const page = await parent.as(bob).open();
	await menu(page, /^Spawn a sub-thread/);
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Profile: Specification' }).click();
	await page.getByRole('menuitemradio', { name: 'Business' }).click();
	await dialog.getByPlaceholder('What should it work on?').fill('e2e: a business sub-thread');
	await dialog.getByRole('button', { name: 'Spawn' }).click();
	await expect(page).toHaveURL(/\/t\//);
	await expect(page).not.toHaveURL(`/t/${parent.id}`);
	expect((await bob.thread(page.url().split('/t/')[1]).get()).profile).toBe('business');
});
