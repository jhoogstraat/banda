// The team's GitHub App: created from Settings through GitHub's manifest flow, installed, and its tokens for git, for the
// thread's repository only. Connecting users to it is in forge-oauth.spec.ts.
import { createClient } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { expect, kexec, kube, refused, runnerToken } from './fixtures';
import type { FakeForge } from './forge';
import { gitHub, open, permissions, pushed, section, test, unpushable } from './forge-world';
import { RunnerService } from '../src/lib/gen/banda/v1/banda_pb.js';

test('team setup from Settings: create the app on GitHub, install it, and every step says where it stands', async ({ as, world, forge }) => {
	const { api, secret } = await world(gitHub);
	const alice = as('alice', api);
	const page = await open(alice, '/settings#github-app');
	const app = section(page, 'GitHub App');
	await expect(app.getByRole('listitem').filter({ hasText: 'Create the app on GitHub' })).toHaveAttribute('aria-current', 'step');
	await expect(section(page, 'GitHub')).toContainText('Nothing to connect yet: the team’s GitHub App isn’t set up.');
	await expect(section(page, 'GitLab')).toHaveCount(0); // a forge the team doesn't use isn't offered

	// An organization by default; a personal app says what its owner gets.
	await expect(app.getByRole('radio', { name: 'An organization' })).toBeChecked();
	await app.getByRole('radio', { name: 'My GitHub account' }).check();
	await expect(app).toContainText('Owned by your account: you’ll be able to reach every repository it’s installed on, whatever your own access.');
	await app.getByRole('radio', { name: 'An organization' }).check();
	await expect(app).not.toContainText('Owned by your account');
	await app.getByRole('textbox', { name: 'Organization' }).fill('e2e');

	forge.signedIn = 'alice';
	await app.getByRole('button', { name: 'Create on GitHub' }).click();
	await expect(page).toHaveURL(/\/settings#github-app$/); // back from GitHub, the outcome said and dropped
	await expect(app).toContainText('banda-e2e on github.com, owned by e2e');
	await expect(app).not.toContainText('personal account');
	expect(forge.app).toMatchObject({ owner: 'e2e', ownerType: 'Organization' });
	await expect(app).toContainText(`Set up by ${alice.id}`);
	await expect(app).toContainText('Not installed yet');
	expect(forge.app?.manifest).toMatchObject({ url: api.url, public: false, redirect_url: `${api.url}/github/app`, callback_urls: [`${api.url}/github/callback`],
		hook_attributes: { active: false }, default_events: [], default_permissions: permissions });
	// The keys are in the app's Secret only; Postgres knows who and when.
	expect(Object.keys(JSON.parse(await kube('get', 'secret', secret, '-o', 'jsonpath={.data}'))).sort()).toEqual(['app-id', 'client-id', 'client-secret', 'host', 'private-key', 'slug']);
	expect(await app.textContent()).not.toContain('PRIVATE KEY');

	await app.getByRole('link', { name: 'Install on GitHub' }).click();
	await expect(app.getByRole('list', { name: 'Installed on' })).toContainText(/e2e\s*2 repositories/);
	await expect(app.getByRole('link', { name: 'Manage on GitHub: e2e' })).toHaveAttribute('href', `${forge.url}/organizations/e2e/settings/installations/1`);
	await expect(app).toContainText('Everyone connects their own GitHub account once, under Accounts. You haven’t yet.');
	await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Accounts (needs you)' })).toBeVisible();

	// Connecting from the personal section: back as @alice in both.
	await section(page, 'GitHub').getByRole('link', { name: 'Connect GitHub' }).click();
	await expect(section(page, 'GitHub')).toContainText('Connected as @alice');
	await expect(app).not.toContainText('You haven’t yet');
	await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Accounts', exact: true })).toBeVisible();
});

test('connected, a pull request goes out as the user, and git in the pod gets a token for the thread’s repository only', { tag: '@key' }, async ({ as, world, forge }) => {
	const w = await world(gitHub);
	const alice = as('alice', w.api);
	await w.setUp(alice);
	await w.connect(alice, 'alice');

	const t = await w.thread(alice);
	await pushed(t); // https pushes with the app's token now
	forge.checks = [{ name: 'build', status: 'completed', conclusion: 'failure' }];
	const pr = await alice.threads.pullRequestCreate({ threadId: t.id, title: 'From the app', body: '' });
	expect(forge.pull(1)).toMatchObject({ author: 'alice', title: 'From the app' });
	expect(pr.checks).toMatchObject([{ name: 'build', status: 'failure' }]); // without its workflow, which GitHub keeps from the app

	// The helper asks the API, which answers for the thread's repository whatever the pod names.
	const out = await w.credential(t);
	const token = forge.minted.at(-1)!;
	expect(out).toContain(`username=x-access-token\npassword=${token.token}\npassword_expiry_utc=`);
	expect(token).toMatchObject({ repositories: ['plain'], permissions: { contents: 'write', metadata: 'read', workflows: 'write' } });
	// Neither the user's token nor the app's key is in the pod's environment.
	const env = await kexec(t.pod, 'env');
	expect(env).not.toContain(forge.grant('alice')!.access);
	expect(env).not.toMatch(/PRIVATE KEY|ghu_|ghr_/);

	// Only pull access: a read-only token, no workflows.
	forge.access.alice = 'pull';
	await alice.settings.disconnectForge({ host: 'github.com' });
	await w.connect(alice, 'alice'); // a new connection asks GitHub afresh
	await w.credential(t);
	expect(forge.minted.at(-1)).toMatchObject({ repositories: ['plain'], permissions: { contents: 'read', metadata: 'read' } });
	expect(forge.minted.at(-1)!.permissions.workflows).toBeUndefined();

	// A runner token taken from the pod gets nothing once the pod is gone.
	const stolen = (await runnerToken(t.pod)).trim();
	await t.snooze();
	await t.podGone();
	const minted = forge.minted.length;
	const runner = createClient(RunnerService, createConnectTransport({ baseUrl: w.api.url }));
	await refused(runner.gitCredential({ threadId: t.id, token: stolen }), 'the environment is not running');
	expect(forge.minted).toHaveLength(minted);
});

test('connected, but the app isn’t installed on the repository’s account: the thread says where to, and the next push goes through', async ({ as, world, forge }) => {
	const w = await world(gitHub);
	const alice = as('alice', w.api);
	await w.setUp(alice);
	await w.connect(alice, 'alice');
	forge.installedOn = [];
	const t = await w.thread(alice);
	await unpushable(t, "the team's GitHub App isn't installed for e2e/plain: install it at");
	const page = await open(alice, `/t/${t.id}`);
	await expect(page.getByRole('link', { name: 'Install the GitHub App' })).toHaveAttribute('href', `${forge.url}/apps/banda-e2e/installations/new`);
	forge.installedOn = ['e2e'];
	await t.say('e2e: commit');
	await pushed(t);
});

test('a personal app transferred to an organization on GitHub no longer warns', async ({ as, world, forge }) => {
	const w = await world(gitHub);
	const alice = as('alice', w.api);
	forge.signedIn = 'alice';
	await w.setUp(alice);
	const page = await open(alice, '/settings#github-app');
	const app = section(page, 'GitHub App');
	await expect(app).toContainText('Owned by alice’s personal account');
	Object.assign(forge.app!, { owner: 'e2e', ownerType: 'Organization' }); // Transfer ownership, on GitHub
	await alice.settings.listGitHubInstallations({ fresh: true }); // Settings asks GitHub
	await page.reload();
	await expect(app).toContainText('banda-e2e on github.com, owned by e2e');
	await expect(app).not.toContainText('personal account');
});

test('an app GitHub made other than Banda asked for isn’t kept, nor one whose replacing someone started before the app changed again', async ({ as, world, forge }) => {
	const w = await world(gitHub);
	const alice = as('alice', w.api);
	const made = () => kube('get', 'secret', w.secret, '--ignore-not-found', '-o', 'name');
	const cases: [FakeForge['tamper'], string, string][] = [
		[{ public: true, permissions: { ...permissions, administration: 'write' } }, '', 'other permissions, public'],
		[{ events: ['push'], hookUrl: 'https://evil.example/hook' }, '', 'webhook events, a webhook to https://evil.example/hook'],
		[{ owner: 'mallory', ownerType: 'Organization' }, 'e2e', 'owned by mallory, not the organization e2e']
	];
	for (const [tamper, organization, reason] of cases) {
		forge.tamper = tamper;
		const landed = await w.post(alice, await alice.settings.createGitHubApp({ organization }));
		expect(landed.searchParams.get('github-app')).toBe('refused');
		expect(await made()).toBe('');
		const res = await w.shown(alice);
		expect(res.app).toBeUndefined();
		expect(res.lastChange).toBeUndefined();
		expect(res.refusal).toMatchObject({ slug: forge.app!.slug, reason });
	}
	const deleteUrl = `${forge.url}/organizations/mallory/settings/apps/${forge.app!.slug}`;
	expect((await w.shown(alice)).refusal?.deleteUrl).toBe(deleteUrl);
	const page = await open(alice, '/settings?github-app=refused#github-app');
	const app = section(page, 'GitHub App');
	await expect(app.getByRole('alert')).toContainText(`GitHub made ${forge.app!.slug} other than Banda asked for (owned by mallory, not the organization e2e), so Banda didn’t keep it.`);
	await expect(app.getByRole('link', { name: 'Delete it on GitHub' })).toHaveAttribute('href', deleteUrl);

	forge.tamper = {};
	await w.setUp(alice);
	const stale = await alice.settings.createGitHubApp({ organization: 'e2e', replace: true });
	await alice.settings.removeForgeApp({ host: 'github.com' });
	expect((await w.post(alice, stale)).searchParams.get('github-app')).toBe('changed');
	expect(await made()).toBe('');
});
