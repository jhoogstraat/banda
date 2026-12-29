// GitLab through the team's OAuth application: set up from Settings by pasting the ID and secret of an application made
// by hand; users give it two grants, api for Banda and write_repository for git, and sandboxes get the git-only one.
// What GitHub has too is in forge-oauth.spec.ts.
import { toJsonString } from '@bufbuild/protobuf';
import { expect, kexec, kube, sql } from './fixtures';
import { gitLab, open, pushed, section, test, unpushable } from './forge-world';
import { GetForgesResponseSchema } from '../src/lib/gen/banda/v1/banda_pb.js';

test('team setup from Settings: where to create the application, the exact values, its ID and secret checked with GitLab', async ({ as, world, forge }) => {
	const { api, secret } = await world(gitLab, { FORGE_HOSTS: 'git.corp.example=gitlab' });
	const alice = as('alice', api);
	const made = forge.gitlabApp!; // on GitLab by hand, as Settings tells them to
	const page = await open(alice, '/settings#gitlab-app');
	const app = section(page, 'GitLab application');
	// A self-hosted GitLab (FORGE_HOSTS) is offered too, and there the instance's admin can own it.
	const host = app.getByRole('combobox', { name: 'Host' });
	await expect(host).toHaveValue('gitlab.com');
	await host.selectOption('git.corp.example');
	await app.getByRole('radio', { name: /The instance/ }).check();
	await expect(app.getByRole('link', { name: 'Open GitLab’s applications page' })).toHaveAttribute('href', `${forge.url}/admin/applications`);
	await host.selectOption('gitlab.com');
	await expect(app.getByRole('listitem').filter({ hasText: 'Create an application on GitLab' })).toHaveAttribute('aria-current', 'step');
	await expect(section(page, 'GitLab')).toHaveCount(0); // nothing to connect: Accounts offers GitLab once the team has it
	// The values GitLab needs, each to copy: the redirect URI exactly, and only the two scopes.
	const values = app.getByRole('definition');
	await expect(app.getByLabel('Values for GitLab')).toContainText(`${api.url}/gitlab/callback`);
	await expect(app.getByLabel('Values for GitLab')).toContainText(/Scopes\s*api\s*write_repository/);
	await expect(values.getByRole('button', { name: 'Copy the redirect uri' })).toBeVisible();
	// Where: a group (recommended, once named); gitlab.com has no instance admin. Never a person's account: whoever
	// can edit the application can get everyone's tokens, which the form says.
	const openGitLab = app.getByRole('link', { name: 'Open GitLab’s applications page' });
	await expect(openGitLab).toHaveCount(0);
	await expect(app.getByRole('radio', { name: /The instance/ })).toHaveCount(0);
	await expect(app.getByRole('radio', { name: /My account/ })).toHaveCount(0);
	await expect(app).toContainText('Whoever can edit the application on GitLab (the group’s Owners) can get tokens for every teammate who connects');
	await app.getByLabel('Group path').fill('e2e/team');
	await expect(openGitLab).toHaveAttribute('href', `${forge.url}/groups/e2e/team/-/settings/applications`);
	const [tab] = await Promise.all([page.waitForEvent('popup'), openGitLab.click()]);
	await tab.close();
	await expect(app.getByRole('listitem').filter({ hasText: 'Paste its ID and secret here' })).toHaveAttribute('aria-current', 'step');

	// A wrong secret is caught before anything is kept.
	await app.getByLabel('Application ID').fill(made.clientId);
	await app.getByLabel('Secret').fill('not-the-secret');
	await app.getByRole('button', { name: 'Save and check' }).click();
	await expect(app.getByRole('alert')).toContainText("GitLab doesn't know that Application ID and Secret on gitlab.com");
	expect(await kube('get', 'secret', secret, '--ignore-not-found')).toBe('');

	await app.getByLabel('Application ID').fill(made.clientId);
	await app.getByLabel('Secret').fill(made.clientSecret);
	await app.getByRole('button', { name: 'Save and check' }).click();
	await expect(app).toContainText(`Set up by ${alice.id}`);
	await expect(app).toContainText('Everyone connects their own GitLab account once, under Accounts. You haven’t yet.');
	// The ID and secret are in the application's Secret only, and the secret never comes back.
	const data = JSON.parse(await kube('get', 'secret', secret, '-o', 'jsonpath={.data}')) as Record<string, string>;
	expect(Object.keys(data).sort()).toEqual(['application-id', 'host', 'secret']);
	expect(Buffer.from(data.secret, 'base64').toString()).toBe(made.clientSecret);
	expect(await page.content()).not.toContain(made.clientSecret);
	expect(toJsonString(GetForgesResponseSchema, await alice.settings.getForges({}))).not.toContain(made.clientSecret);
	await expect(section(page, 'GitLab').getByRole('link', { name: 'Connect GitLab' })).toBeVisible();

	// Connecting from the personal section: GitLab asks for both grants, and both sections say @alice.
	forge.signedIn = 'alice';
	await section(page, 'GitLab').getByRole('link', { name: 'Connect GitLab' }).click();
	await expect(section(page, 'GitLab')).toContainText('Connected as @alice');
	await expect(app).not.toContainText('You haven’t yet');
	expect(forge.authorized).toEqual(['api', 'write_repository']);
});

test('a team without GitLab sees one quiet line, not the walk-through, until someone asks for it', async ({ as, world }) => {
	const { api } = await world(gitLab);
	const page = await open(as('alice', api), '/settings');
	const app = section(page, 'GitLab application');
	await expect(app).toContainText('Not set up. Only needed if the team’s repositories are on GitLab');
	await expect(app.getByRole('list')).toHaveCount(0);
	await app.getByRole('button', { name: 'Set up GitLab' }).click();
	await expect(app.getByRole('listitem').filter({ hasText: 'Create an application on GitLab' })).toHaveAttribute('aria-current', 'step');
	await app.getByRole('button', { name: 'Cancel' }).click();
	await expect(app.getByRole('button', { name: 'Set up GitLab' })).toBeVisible();
});

test('no application on the thread’s host: the push line says to set one up, with the button for it', async ({ as, world }) => {
	const w = await world(gitLab);
	const bob = as('bob', w.api);
	const t = await w.thread(bob);
	await unpushable(t, 'set up GitLab for gitlab.com in Settings');
	const page = await open(bob, `/t/${t.id}`);
	await expect(page.getByRole('link', { name: 'Set up GitLab' })).toHaveAttribute('href', '/settings#gitlab-app');
});

test('connected: a merge request goes out as the user, and git in the pod gets the git-only token, which can’t call the API', { tag: '@key' }, async ({ as, world, forge }) => {
	const w = await world(gitLab);
	const alice = as('alice', w.api);
	await w.setUp(alice);

	// Cancelling the second consent connects nothing, and the first grant is revoked at once.
	forge.denies = 'write_repository';
	await w.connect(alice, 'alice', 'denied');
	expect(forge.grants.map((g) => [g.scope, !!g.revoked])).toEqual([['api', true]]);
	expect(await w.stored(alice)).toEqual({});
	forge.denies = '';
	await w.connect(alice, 'alice');
	const [apiGrant, gitGrant] = w.grants('alice');
	expect(Object.keys(await w.stored(alice)).sort()).toEqual(['access-token', 'expires-at', 'git-access-token', 'git-expires-at', 'git-refresh-token', 'refresh-token']);

	const t = await w.thread(alice);
	await pushed(t);
	await alice.threads.pullRequestCreate({ threadId: t.id, title: 'From GitLab', body: '' });
	expect(forge.pull(1)).toMatchObject({ author: 'alice', title: 'From GitLab' });

	// The helper asks the API, which answers with the owner's git grant whatever the pod names.
	const out = await w.credential(t);
	expect(out).toContain(`username=oauth2\npassword=${gitGrant.access}\npassword_expiry_utc=`);
	const expiry = Number(out.match(/password_expiry_utc=(\d+)/)![1]);
	expect(expiry * 1000 - Date.now()).toBeGreaterThan(110 * 60_000); // GitLab's two hours, less what passed
	// That token does git only: GitLab's API refuses it. The api token never enters the pod.
	const asPod = await fetch(`${forge.url}/api/v4/user`, { headers: { Authorization: `Bearer ${gitGrant.access}` } });
	expect(asPod.status).toBe(403);
	expect(await asPod.json()).toMatchObject({ error: 'insufficient_scope' });
	const env = await kexec(t.pod, 'env');
	for (const v of [apiGrant.access, apiGrant.refresh, gitGrant.refresh, gitGrant.access, forge.gitlabApp!.clientSecret]) expect(env).not.toContain(v);
});

test('on GitLab itself the header opens a merge request: created by the connected owner, a link to GitLab’s form for everyone else', async ({ as, world, forge }) => {
	const w = await world(gitLab);
	const [alice, bob] = [as('alice', w.api), as('bob', w.api)];
	await w.setUp(alice);
	await w.connect(alice, 'alice');
	const t = await w.thread(alice);
	await pushed(t);
	const { branch } = await t.get();

	const bobs = await open(bob, `/t/${t.id}`);
	const q = new URLSearchParams({ 'merge_request[source_branch]': branch, 'merge_request[target_branch]': 'main' });
	await expect(bobs.getByRole('link', { name: 'Open a merge request' })).toHaveAttribute('href', `${forge.url}/e2e/plain/-/merge_requests/new?${q}`);

	const page = await open(alice, `/t/${t.id}`);
	await page.getByRole('button', { name: 'Create a merge request' }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Title').fill('From the header');
	await dialog.getByRole('button', { name: 'Create merge request' }).click();
	await expect(dialog).toBeHidden();
	expect(forge.pull(1)).toMatchObject({ author: 'alice', title: 'From the header' });
	await expect(page.getByRole('button', { name: /^MR !1/ })).toBeVisible();
});

test('a merge request already open for the branch: the dialog says so in GitLab’s words, and links it', async ({ as, world, forge }) => {
	const w = await world(gitLab);
	const alice = as('alice', w.api);
	await w.setUp(alice);
	await w.connect(alice, 'alice');
	const t = await w.thread(alice);
	await pushed(t);
	const page = await open(alice, `/t/${t.id}`);
	await page.getByRole('button', { name: 'Create a merge request' }).click();
	const dialog = page.getByRole('dialog');
	await forge.open((await t.get()).branch, 'Someone was first');
	await dialog.getByLabel('Title').fill('Too late');
	await dialog.getByRole('button', { name: 'Create merge request' }).click();
	await expect(dialog.getByText('GitLab: Another open merge request already exists for this source branch: !1', { exact: true })).toBeVisible();
	await dialog.getByRole('button', { name: 'Link the open one for this branch' }).click();
	await expect(page.getByRole('button', { name: /^MR !1/ })).toBeVisible();
});

test('the repository chip lists the projects of a connected GitLab account and searches GitLab', async ({ as, world, forge }) => {
	const w = await world(gitLab);
	const alice = as('alice', w.api);
	await w.setUp(alice);
	await w.connect(alice, 'alice');
	forge.gitlabProjects = ['e2e/plain', 'e2e/archive-2019'];
	const page = await open(alice, '/');
	await page.getByRole('button', { name: /Choose repository|main$/ }).first().click();
	await expect(page.getByRole('menuitemradio', { name: 'e2e/plain' })).toBeVisible();
	await page.getByLabel('Repository URL').fill('archive');
	await expect(page.getByRole('menuitemradio', { name: 'e2e/archive-2019' })).toBeVisible();
	await expect(page.getByRole('menuitemradio', { name: 'e2e/plain' })).toHaveCount(0);
	await expect.poll(() => forge.calls.includes('GET /api/v4/projects')).toBe(true);
});

test('the git grant is renewed on its own, when it expires or GitLab says so early; revoked, the next push says to reconnect, not git’s “Access denied”', async ({ as, world, forge }) => {
	const w = await world(gitLab);
	const alice = as('alice', w.api);
	await w.setUp(alice);
	forge.ttl = 60; // within the 5 minutes before expiry: the first use of each grant refreshes
	await w.connect(alice, 'alice');
	const first = w.grants('alice')[1].refresh;
	const t = await w.thread(alice);
	await pushed(t);
	await Promise.all([w.credential(t), w.credential(t)]);
	const times = (token: string) => forge.refreshed.filter((r) => r === token).length;
	expect(times(first)).toBe(1); // by whichever asked first
	const [, git] = w.grants('alice');
	expect(await w.stored(alice)).toMatchObject({ 'git-access-token': git.access, 'git-refresh-token': git.refresh });
	const second = git.refresh;
	git.expired = true; // nothing but handing it out tests it
	expect(await w.credential(t)).toContain(`password=${w.grants('alice')[1].access}`);
	expect(times(second)).toBe(1);

	forge.revokeAll('alice'); // with nothing polling
	expect(await w.credential(t)).toContain('Banda: reconnect GitLab in Settings');
	await t.say('e2e: commit');
	await unpushable(t, 'reconnect GitLab');
	const page = await open(alice, `/t/${t.id}`);
	await expect(page.getByRole('link', { name: 'Reconnect GitLab' }).first()).toBeVisible();
	await expect(page.getByText('Access denied')).toHaveCount(0);
});

test('both grants must come from one GitLab account: otherwise both are revoked, and Settings says which account to sign in as', async ({ as, world, forge }) => {
	const w = await world(gitLab);
	const alice = as('alice', w.api);
	await w.setUp(alice);
	forge.signedInFor = { write_repository: 'mallory' }; // the browser's GitLab session changed between the two
	await w.connect(alice, 'alice', 'account');
	expect(forge.grants.map((g) => [g.login, g.scope, !!g.revoked])).toEqual([
		['alice', 'api', true],
		['mallory', 'write_repository', true]
	]);
	expect(await w.stored(alice)).toEqual({});
	expect((await w.shown(alice)).connection).toBeUndefined();
	const page = await open(alice, '/settings?gitlab=account&login=alice#gitlab');
	await expect(section(page, 'Accounts').getByRole('status')).toContainText('Both approvals have to come from one GitLab account');
	await expect(section(page, 'Accounts').getByRole('status')).toContainText('sign in to GitLab as @alice');
});

test('the git token is redacted from what the pod sends: terminal output, the agent’s text, and so the database', { tag: '@key' }, async ({ as, world, forge }) => {
	const w = await world(gitLab);
	const alice = as('alice', w.api);
	await w.setUp(alice);
	await w.connect(alice, 'alice');
	const t = await w.thread(alice);
	await pushed(t);
	const token = w.grants('alice')[1].access; // what GitCredential handed the pod; no shape the runner knows
	const out = await t.terminal(`printf 'protocol=https\\nhost=gitlab.com\\npath=e2e/plain.git\\n\\n' | git credential fill`);
	expect(out).toContain('password=[redacted]');
	expect(out).not.toContain(token);
	await t.say(`e2e-echo e2e-noop the token is ${token}`);
	const said = (await t.of('agentText')).map((x) => x.text).join('\n');
	expect(said).toContain('the token is [redacted]');
	expect(said).not.toContain(token);
	expect(await sql(`select count(*) from events where thread_id = '${t.id}' and body->>'actor' = 'agent' and body::text like '%${token}%'`, w.api.db)).toBe('0');
});
