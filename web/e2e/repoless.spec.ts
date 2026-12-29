// Threads without a repository: the agent works in an empty folder that lives only in the thread's volume.
import { AutoPushState, SetupState } from '../src/lib/gen/banda/v1/banda_pb.js';
import { expect, kube, refused, repo, sql, Status, test, until, type Thread } from './fixtures.ts';

const files = async (t: Thread) => (await t.user.threads.listFiles({ threadId: t.id })).paths;

test('a thread without a repository: no branches, setup or pushes; its turn writes files in an empty folder that settling keeps and a prompt resumes', { tag: '@key' }, async ({ as }) => {
	const alice = as('alice');
	const word = `quokka${Date.now()}`;
	const t = await alice.create({ repoUrl: '', baseBranch: 'main', prompt: `e2e: write a file ${word}` });
	let info = await t.waitForStatus(Status.AWAITING_INPUT);
	expect([info.repoUrl, info.branch, info.baseBranch, info.diff]).toEqual(['', '', '', '']);
	expect(await files(t)).toEqual(['hello1.txt']);
	expect(await t.terminal('pwd; test -e .git || echo no-git')).toMatch(/\/home\/banda\/work\s+no-git/);
	expect(await t.of('setupStep')).toEqual([]); // no checkout, tools or setup.sh; the fake is logged in
	expect(await refused(alice.threads.push({ threadId: t.id }))).toContain('no repository');
	expect(await t.mcp('read_thread', { thread_id: t.id })).toContain('Repo: none');
	expect((await alice.threads.search({ query: word, repoUrl: '' })).results.map((r) => r.threadId)).toEqual([t.id]); // the “No repository” project
	expect((await alice.threads.search({ query: word, repoUrl: repo() })).results).toEqual([]);

	await test.step('settling suspends it and never schedules its deletion: the work lives only in the volume', async () => {
		await alice.threads.settle({ threadId: t.id, settled: true });
		expect((await t.get()).status).toBe(Status.SUSPENDED);
		await t.podGone();
		expect(await kube('get', 'sandbox', t.pod, '-o', 'jsonpath={.spec.shutdownTime}')).toBe('');
		expect(await sql(`SELECT env_pushed FROM threads WHERE id = '${t.id}'`)).toBe('f');
	});

	await test.step('a prompt resumes it with its files', async () => {
		info = await t.turn(() => t.send('e2e: and another'));
		expect(await files(t)).toEqual(['hello1.txt', 'hello2.txt']);
		expect(info.diff).toBe('');
		expect(await t.of('autoPush')).toHaveLength(0); // no push lines in the chat
	});
});

test('a fork of a thread without a repository carries the conversation, not the files', async ({ as }) => {
	const bob = as('bob');
	const src = await as('alice').create({ repoUrl: '', prompt: 'e2e: the source’s ask' });
	await src.waitForStatus(Status.AWAITING_INPUT);
	await src.turn(() => src.send('e2e: one more'));
	const { threads } = await bob.threads.fork({ threadId: src.id, prompt: 'e2e-echo carry on' });
	const fork = bob.thread(threads[0].id);
	const info = await fork.waitForStatus(Status.AWAITING_INPUT);
	expect([info.repoUrl, info.branch, info.forkedFrom?.threadId]).toEqual(['', '', src.id]);
	const prompt = (await fork.prompts())[0];
	expect(prompt).toContain('you start in an empty folder');
	expect(prompt).toContain('e2e: the source’s ask');
	expect(await files(fork)).toEqual(['hello1.txt']); // its own turn's, not the source's two
	expect((await fork.of('setupStep')).filter((s) => s.id === 'fork')).toHaveLength(0);
});

test('sub-threads of a thread without a repository have none either, from MCP and from a teammate; a race needs no repository', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const parent = await alice.create({ repoUrl: '' });
	await parent.waitForStatus(Status.AWAITING_INPUT);
	const out = await parent.mcp('create_thread', { prompt: 'e2e: a sub-thread' });
	const child = alice.thread(out.match(/thread_id[^a-z0-9]+([a-z0-9]{26})/)![1]);
	const info = await child.waitForStatus(Status.AWAITING_INPUT);
	expect([info.parentId, info.repoUrl, info.branch, info.baseBranch]).toEqual([parent.id, '', '', '']);
	expect(await files(child)).toEqual(['hello1.txt']);
	const { threads: [thread] } = await bob.threads.createThreads({ parentId: parent.id, prompt: 'e2e: bob’s sub-thread' });
	expect([thread?.repoUrl, thread?.branch]).toEqual(['', '']);
	const { threads } = await alice.threads.createThreads({ repoUrl: '', prompt: 'e2e: race', tries: [{}, { model: 'claude-sonnet-5-5' }] });
	expect(threads.map((t) => [t.repoUrl, t.branch])).toEqual([['', ''], ['', '']]);
});

test('browser: a thread started with “No repository” shows its files, no diff or push, and has a project of its own in the sidebar', async ({ as }) => {
	const alice = as('alice');
	const page = await alice.page();
	await page.goto('/');
	await page.getByRole('button', { name: 'Choose repository' }).click();
	await page.getByRole('menuitemradio', { name: 'No repository' }).click();
	await expect(page.getByLabel('Base branch')).toHaveCount(0);
	await page.getByPlaceholder('Describe the task.').fill('e2e: notes for the launch');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/t\/[a-z0-9]{26}$/);
	await expect(page.getByText('No repository', { exact: true })).toBeVisible();
	await expect(page.getByText('Created hello1.txt')).toBeVisible({ timeout: 90_000 });

	await page.getByRole('button', { name: 'Toggle right pane' }).click();
	const pane = page.getByRole('tabpanel', { name: 'Files' }); // the pane opens on Files: there is no Diff tab
	await expect(pane.getByRole('button', { name: 'hello1.txt', exact: true })).toBeVisible();
	await expect(page.getByRole('tab', { name: 'Diff' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Push the branch to origin' })).toHaveCount(0);
	const composer = page.getByPlaceholder('Ask the agent…');
	await composer.fill('e2e: another file');
	await composer.press('Enter');
	await expect(pane.getByRole('button', { name: 'hello2.txt', exact: true })).toBeVisible({ timeout: 90_000 }); // listed once the turn ends

	await test.step('the sidebar’s project filter files it under “No repository”, apart from a thread with one', async () => {
		await (await alice.create({ repoUrl: repo(), prompt: 'e2e: with a repository' })).waitForStatus(Status.AWAITING_INPUT);
		const sidebar = page.getByRole('region', { name: 'Ready' });
		await expect(sidebar.getByRole('link', { name: /e2e: with a repository/ })).toBeVisible();
		await page.getByRole('button', { name: 'Filter by project' }).click();
		await page.getByRole('menuitemradio', { name: 'No repository' }).click();
		await expect(page.getByRole('button', { name: 'Project: No repository' })).toBeVisible();
		await expect(sidebar.getByRole('link', { name: /e2e: notes for the launch/ })).toBeVisible();
		await expect(page.getByRole('link', { name: /e2e: with a repository/ })).toHaveCount(0);
	});
});

test('the owner adds a repository: the files the agent wrote stay, as changes in the diff on its new branch; then it pushes and settles like any thread', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.create({ repoUrl: '', prompt: 'e2e: write a file' });
	await t.waitForStatus(Status.AWAITING_INPUT);
	await t.turn(() => t.send('e2e-file:README e2e: mine')); // the repository has a README too
	expect(await refused(bob.threads.addRepository({ threadId: t.id, repoUrl: repo() }))).toContain('only the thread owner');
	expect(await refused(alice.threads.addRepository({ threadId: t.id, repoUrl: 'ext::sh -c touch% /tmp/pwned' }))).toContain('must be an https');

	const page = await alice.page();
	await page.goto(`/t/${t.id}`);
	await page.getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: 'Add a repository' }).click();
	await page.getByLabel('Repository URL').fill(repo());
	await page.getByRole('button', { name: 'Add repository' }).click();
	await expect(page.getByText(/added e2e-git\/plain · main/)).toBeVisible();
	const info = await t.waitFor('to be ready on its repository', (i) => i.repoUrl === repo() && i.status === Status.AWAITING_INPUT);
	expect([info.branch, info.baseBranch]).toEqual([`banda/${t.id}`, 'main']);
	expect((await t.of('repoAdded')).map((r) => [r.repoUrl, r.baseBranch])).toEqual([[repo(), 'main']]);
	expect((await t.events()).find((e) => e.kind.case === 'repoAdded')?.actor).toBe(alice.id);
	expect((await t.of('notice')).map((n) => n.text).join('\n')).toContain('The files that were already in the folder are kept');
	const diff = (await t.waitFor('to report its diff', (i) => i.diff !== '')).diff;
	expect(diff).toContain('+++ b/hello1.txt');
	expect(diff).toMatch(/--- a\/README\n\+\+\+ b\/README\n[^]*-Hello World!/);
	expect(await t.terminal('git status --porcelain; git branch --show-current')).toMatch(/M README[^]*\?\? hello1\.txt[^]*banda\//);
	await page.getByRole('button', { name: 'Toggle right pane' }).click();
	await expect(page.getByRole('tab', { name: 'Diff' })).toBeVisible();
	expect(await refused(alice.threads.addRepository({ threadId: t.id, repoUrl: repo() }))).toContain("can't be changed");

	await test.step('a turn that commits pushes everything to origin; settling then finds it all there', async () => {
		await t.turn(() => t.send('e2e: commit it all'));
		await t.waitFor('pushed', (i) => i.autoPush === AutoPushState.PUSHED, 30_000);
		expect(await t.origin(`show --stat --format=%s banda/${t.id}`)).toMatch(/hello 2[^]*README[^]*hello1\.txt[^]*hello2\.txt/);
		await alice.threads.settle({ threadId: t.id, settled: true });
		await until(async () => (await sql(`SELECT env_pushed FROM threads WHERE id = '${t.id}'`)) === 't', () => 'env_pushed is still false');
	});
});

test('a repository whose checkout failed is corrected from the error: the folder was left untouched, its files become changes; then it stays', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.create({ repoUrl: '', prompt: 'e2e: write a file' });
	await t.waitForStatus(Status.AWAITING_INPUT);
	await alice.threads.addRepository({ threadId: t.id, repoUrl: repo('nope') });
	await t.waitForStatus(Status.ERRORED);
	const failed = (await t.of('setupStep')).find((s) => s.id === 'checkout' && s.state === SetupState.FAILED);
	expect(failed?.output).toContain('nope.git');
	// No half-made repository in the folder or beside it to confuse the next try.
	expect(await t.terminal('ls -A; test -e ~/.banda/adopt.git || echo no-temp')).toMatch(/^hello1\.txt\s+no-temp/m);

	const page = await alice.page();
	await page.goto(`/t/${t.id}`);
	const banner = page.getByRole('alert').filter({ hasText: 'Setup failed: Check out' });
	await expect(banner.getByLabel(/Output of Check out/)).toContainText('nope.git');
	await banner.getByRole('button', { name: 'Change the repository' }).click();
	await expect(page.getByLabel('Repository URL')).toHaveValue(repo('nope'));
	await page.getByLabel('Repository URL').fill(repo());
	await page.getByRole('button', { name: 'Change repository' }).click();
	await t.waitFor('to be ready on the corrected repository', (i) => i.repoUrl === repo() && i.status === Status.AWAITING_INPUT);
	expect((await t.of('repoAdded')).map((r) => r.repoUrl)).toEqual([repo('nope'), repo()]);
	expect((await t.waitFor('to report its diff', (i) => i.diff !== '')).diff).toContain('+++ b/hello1.txt');
	expect(await t.terminal('git status --porcelain')).toContain('?? hello1.txt');
	expect(await refused(alice.threads.addRepository({ threadId: t.id, repoUrl: repo('nope') }))).toContain("can't be changed");
	expect(await refused(alice.threads.addRepository({ threadId: t.id, repoUrl: '' }))).toContain("can't be changed");
});

test('a repository whose checkout failed is removed from the “…” menu: back to a working thread without one', async ({ as }) => {
	const alice = as('alice');
	const t = await alice.create({ repoUrl: '', prompt: 'e2e: write a file' });
	await t.waitForStatus(Status.AWAITING_INPUT);
	await alice.threads.addRepository({ threadId: t.id, repoUrl: repo(), baseBranch: 'no-such-branch' });
	await t.waitForStatus(Status.ERRORED);
	expect(await refused(as('bob').threads.addRepository({ threadId: t.id, repoUrl: '' }))).toContain('only the thread owner');

	const page = await alice.page();
	await page.goto(`/t/${t.id}`);
	await expect(page.getByRole('alert').filter({ hasText: 'Setup failed: Check out' })).toBeVisible();
	await page.getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: 'Change the repository' }).click();
	await expect(page.getByLabel('Base branch')).toHaveValue('no-such-branch');
	await page.getByRole('button', { name: 'Remove the repository' }).click();
	await expect(page.getByText(/removed the repository/)).toBeVisible();
	const info = await t.waitFor('to be ready without a repository', (i) => i.repoUrl === '' && i.status === Status.AWAITING_INPUT);
	expect([info.branch, info.baseBranch]).toEqual(['', '']);
	await t.turn(() => t.send('e2e: and another'));
	expect(await files(t)).toEqual(['hello1.txt', 'hello2.txt']);
	expect(await t.terminal('test -e .git || echo no-git')).toContain('no-git');
});
