// Connecting to the team's app on GitHub and on GitLab (internal/api/forgeconnect.go, forgeapps.go): what holds for
// both. What only one of them has is in github-app.spec.ts and gitlab-app.spec.ts.
import { expect, kube, refused, sql, until } from './fixtures';
import { gitHub, gitLab, open, pushed, section, test, unpushable } from './forge-world';

for (const on of [gitHub, gitLab]) {
	const { name, kind, host, app: appName } = on;

	test.describe(name, () => {
		test('not connected: every place says so, with the button for it, which comes back to the thread; then the next push goes through', async ({ as, world, forge }) => {
			const w = await world(on);
			const bob = as('bob', w.api);
			await w.setUp(as('alice', w.api));
			const t = await w.thread(bob);
			await unpushable(t, `connect ${name} in Settings, so Banda can push as you`);
			expect(await w.credential(t)).toContain(`Banda: connect ${name} in Settings`);
			await refused(bob.threads.pullRequestCreate({ threadId: t.id, title: 'x' }), `Connect ${name} in Settings to do this on ${host}`);

			const page = await open(bob, `/t/${t.id}`);
			await expect(page.getByText(`connect ${name}, so Banda can push as you`)).toBeVisible(); // the button says what
			// Straight to the forge, and back to the thread once connected.
			const connect = page.getByRole('link', { name: `Connect ${name}` });
			const back = `${on.connect}${on.connect.includes('?') ? '&' : '?'}back=`;
			await expect(connect).toHaveAttribute('href', back + encodeURIComponent(`/t/${t.id}`));
			await page.goto('/');
			await page.getByRole('button', { name: 'e2e/plain main' }).click(); // the composer starts on bob's project
			await page.getByRole('menuitem', { name: `Connect ${name} to list your repositories on ${host}` }).click();
			await expect(page).toHaveURL(new RegExp(`/settings#${kind}$`));
			await expect(section(page, name).getByRole('link', { name: `Connect ${name}` })).toHaveAttribute('href', on.connect);

			forge.signedIn = 'bob';
			// Back only to a thread's page: anywhere else is Settings.
			const elsewhere = await w.follow(bob, w.api.url + back + encodeURIComponent('//evil.example/t/x'));
			expect(elsewhere.searchParams.get(kind)).toBe('connected');
			const landed = await w.follow(bob, w.api.url + back + encodeURIComponent(`/t/${t.id}`));
			expect(landed.pathname + landed.search).toBe(`/t/${t.id}`);
			await page.goto(`/t/${t.id}`);
			await expect(page.getByText('Connected as @bob')).toBeVisible();
			await expect(connect).toHaveCount(0);
			await t.say('e2e: commit');
			await pushed(t);
		});

		test('refresh tokens rotate: one refresh, the new pair saved; revoked on the forge, Settings offers to reconnect', async ({ as, world, forge }) => {
			const w = await world(on);
			const alice = as('alice', w.api);
			await w.setUp(alice);
			forge.ttl = 60; // within the 5 minutes before expiry: the first use refreshes
			await w.connect(alice, 'alice');
			const first = w.grants('alice').map((g) => g.refresh);
			expect((await w.stored(alice))['refresh-token']).toBe(first[0]);

			for (const { repos } of await Promise.all([alice.threads.listForgeRepos({}), alice.threads.listForgeRepos({})]))
				expect(repos.map((r) => r.name)).toEqual(['e2e/plain', 'e2e/profiles']);
			expect(forge.refreshed).toEqual([first[0]]); // once, though two calls needed it; GitLab's git grant untouched
			const [now] = w.grants('alice');
			expect(now.refresh).not.toBe(first[0]);
			expect(await w.stored(alice)).toMatchObject({ 'access-token': now.access, 'refresh-token': now.refresh });
			await alice.threads.listForgeRepos({ query: 'plain' });
			expect(forge.refreshed).toHaveLength(1); // the new token lasts for hours

			forge.revokeAll('alice');
			await alice.threads.listForgeRepos({});
			await until(async () => (await w.shown(alice)).connection?.broken, () => 'the connection to show as broken');
			expect(await w.stored(alice)).toEqual({});
			const account = section(await open(alice, `/settings#${kind}`), name);
			await expect(account).toContainText(`${name} no longer accepts your connection as @alice`);
			await expect(account.getByRole('link', { name: `Reconnect ${name}` })).toBeVisible();
		});

		test('an access token the forge calls expired before Banda thought it would is refreshed, not taken for a revocation', async ({ as, world, forge }) => {
			const w = await world(on);
			const alice = as('alice', w.api);
			await w.setUp(alice);
			await w.connect(alice, 'alice');
			const [grant] = w.grants('alice');
			const first = grant.refresh;
			grant.expired = true;
			await alice.threads.listForgeRepos({}); // this call fails, the next one works
			await until(async () => (await w.stored(alice))['refresh-token'] === w.grants('alice')[0].refresh && forge.refreshed.length > 0, () => 'the new pair to be saved');
			expect(forge.refreshed).toEqual([first]);
			expect((await alice.threads.listForgeRepos({})).repos).toHaveLength(2);
			expect(forge.grants.some((g) => g.revoked)).toBe(false);
			expect((await w.shown(alice)).connection?.broken).toBe(false);
		});

		test('a refresh refused for the app’s credentials, a rate limit or an outage keeps the connection; Settings says the app needs attention', async ({ as, world, forge }) => {
			const w = await world(on);
			const alice = as('alice', w.api);
			await w.setUp(alice);
			forge.ttl = 60; // the first use of each grant refreshes
			await w.connect(alice, 'alice');
			const kept = await w.stored(alice);

			// Someone renewed the secret on the forge: alice revoked nothing, so her tokens stay.
			forge.refreshFails = on.refusesApp;
			const t = await w.thread(alice);
			await unpushable(t, on.appRefused);
			expect(await w.credential(t)).toContain(on.appRefused);
			const shown = await w.shown(alice);
			expect(shown.app?.needsAttention).toBe(true);
			expect(shown.connection?.broken).toBe(false);
			expect(await w.stored(alice)).toEqual(kept);
			const page = await open(alice, `/settings#${kind}`);
			await expect(section(page, name)).toContainText(`The team’s ${appName} for ${host} needs attention: ${name} refused its ID or secret`);
			await expect(section(page, appName)).toContainText(`${name} refused this ${kind === 'gitlab' ? 'application' : 'app'}’s ID or secret when renewing a connection`);

			for (const fails of [429, 503, 'invalid_request']) {
				forge.refreshFails = fails;
				expect(await w.credential(t)).toContain(`${name} couldn't renew your connection just now`);
				expect((await w.shown(alice)).connection?.broken).toBe(false);
				expect(await w.stored(alice)).toEqual(kept);
			}

			// Fixed: the kept refresh token works, and the warning goes.
			forge.refreshFails = undefined;
			expect(await w.credential(t)).toMatch(/^password=\w+$/m);
			expect((await w.shown(alice)).app?.needsAttention).toBe(false);
		});

		test('disconnect revokes every grant on the forge and forgets the tokens', async ({ as, world, forge }) => {
			const w = await world(on);
			const alice = as('alice', w.api);
			await w.setUp(alice);
			await w.connect(alice, 'alice');
			const page = await open(alice, `/settings#${kind}`);
			const account = section(page, name);
			await expect(account).toContainText('Connected as @alice');
			await account.getByRole('button', { name: 'Disconnect' }).click();
			await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
			await expect(account.getByRole('link', { name: `Connect ${name}` })).toBeVisible();
			await expect(account).toContainText('Not connected');
			expect(forge.grants.map((g) => [g.scope, g.revoked])).toEqual(on.scopes.map((s) => [s, true]));
			expect(await w.stored(alice)).toEqual({});
		});

		test('a GIT_TOKEN secret still works for whoever hasn’t connected, and Settings calls it deprecated', async ({ as, world, forge }) => {
			const w = await world(on);
			const carol = as('carol', w.api);
			await w.setUp(carol);
			forge.tokens['carol-token'] = 'carol';
			await carol.settings.setSecret({ name: 'GIT_TOKEN', value: 'carol-token' });
			const t = await w.thread(carol);
			await pushed(t);
			await carol.threads.pullRequestCreate({ threadId: t.id, title: 'Legacy', body: '' });
			expect(forge.pull(1).author).toBe('carol');
			// git asks Banda first, which says why not, then GIT_TOKEN's helper answers.
			const out = await w.credential(t);
			expect(out).toContain(`Banda: connect ${name} in Settings`);
			expect(out).toContain('password=carol-token');
			await expect(section(await open(carol, `/settings#${kind}`), name)).toContainText(
				kind === 'gitlab' ? 'Until you connect, Banda uses your GITLAB_TOKEN or GIT_TOKEN secret.' : 'Until you connect, Banda uses your GIT_TOKEN secret on github.com.'
			);
		});

		test('replacing the app is asked for, ends every connection through the old one and tells everyone who did it; so does removing it', { tag: '@key' }, async ({ as, world, forge }) => {
			const w = await world(on);
			const [alice, bob] = [as('alice', w.api), as('bob', w.api)];
			forge.signedIn = 'alice';
			await w.setUp(alice); // on GitHub in alice's own account
			await w.connect(alice, 'alice');
			await w.connect(bob, 'bob');
			const wasId = forge.grants[0].clientId;
			const was = kind === 'gitlab' ? `${wasId.slice(0, 12)}…` : 'banda-e2e';
			const page = await open(bob, `/settings#${kind}-app`);
			const app = section(page, appName);
			await expect(app).toContainText(`Set up by ${alice.id}`);

			// Not without asking for it, and Settings says first what it does.
			if (kind === 'gitlab') {
				w.nextApp();
				await refused(w.setGitLabApp(bob), "the team already has a GitLab application for gitlab.com: replacing it ends everyone's connection, so it has to be asked for");
				await app.getByRole('button', { name: 'Replace the application on gitlab.com' }).click();
				await expect(app.getByRole('group', { name: 'Replace the application' })).toContainText('ends everyone’s GitLab connection on gitlab.com');
				await app.getByLabel('Application ID').fill(forge.gitlabApp!.clientId);
				await app.getByLabel('Secret').fill(forge.gitlabApp!.clientSecret);
				await app.getByRole('button', { name: 'Replace and check' }).click();
			} else {
				await refused(bob.settings.createGitHubApp({ organization: 'e2e' }), 'the team already has the GitHub App banda-e2e');
				await expect(app).toContainText('Owned by alice’s personal account: they reach every repository it’s installed on, whatever their own access.');
				await app.getByRole('button', { name: 'Replace the app…' }).click();
				const confirm = app.getByRole('group', { name: 'Replace the app' });
				await expect(confirm).toContainText('Replacing banda-e2e ends everyone’s GitHub connection.');
				await expect(confirm).toContainText('each teammate connects again, and an owner of e2e installs the new app there');
				await confirm.getByRole('textbox', { name: 'Organization' }).fill('e2e');
				await confirm.getByRole('button', { name: 'Replace on GitHub' }).click();
				await expect(page).toHaveURL(/\/settings#github-app$/);
				await expect(app).toContainText('banda-e2e-2 on github.com, owned by e2e');
			}
			await expect(app).toContainText(`Replaced by ${bob.id} · just now, was ${was}`);

			// Every grant was revoked with the old app's own credentials, and the tokens and connections are gone.
			expect(forge.grants.map((g) => [g.login, g.scope, g.clientId, g.revoked])).toEqual(['alice', 'bob'].flatMap((login) => on.scopes.map((s) => [login, s, wasId, true])));
			for (const u of [alice, bob]) {
				expect(await w.stored(u)).toEqual({});
				expect((await w.shown(u)).connection).toBeUndefined();
			}
			const next = (await w.shown(alice)).app!.name;
			expect(await sql(`select concat_ws(' ', action, by_user, was_name) from forge_app_changes order by id`, w.api.db)).toBe(
				`created ${alice.id} \nreplaced ${bob.id} ${kind === 'gitlab' ? wasId : was}`
			);

			// alice hears who did it, until she connects again.
			const alices = await open(alice, `/settings#${kind}`);
			const account = section(alices, name);
			const theApp = kind === 'gitlab' ? 'GitLab application for gitlab.com just now' : 'GitHub App just now';
			await expect(account).toContainText(`${bob.id} replaced the team’s ${theApp}${kind === 'github' ? ' (it was banda-e2e, owned by alice)' : ''}, which ended every connection to the old one. Connect again to keep working as you.`);
			await w.connect(alice, 'alice');
			await alices.reload();
			await expect(account).toContainText('Connected as @alice');
			await expect(account).not.toContainText('replaced the team’s');

			await page.reload();
			await app.getByRole('button', { name: /^Remove .*from Banda$/ }).click();
			await expect(page.getByRole('dialog')).toContainText('Settings shows everyone that you removed it');
			await page.getByRole('dialog').getByRole('button', { name: /^Remove app/ }).click();
			await expect(app).toContainText(kind === 'gitlab' ? `${bob.id} removed the application on gitlab.com · just now, was ${next.slice(0, 12)}…` : `Removed by ${bob.id} · just now, was ${next} owned by e2e`);
			expect(await kube('get', 'secret', w.secret, '--ignore-not-found')).toBe('');
			expect(forge.grants.every((g) => g.revoked)).toBe(true);
			await alices.reload();
			await expect(account).toContainText(`${bob.id} removed the team’s ${theApp}${kind === 'github' ? ` (${next})` : ''}, which ended every connection to it.`);
		});

		test('an app made by hand can’t be replaced from Settings, and another one in its Secret ends the connections through it', async ({ as, world, forge }) => {
			test.setTimeout(240_000); // Banda reads a Secret made by hand every 30 s
			const w = await world(on);
			const alice = as('alice', w.api);
			await kube('create', 'secret', 'generic', w.secret, ...Object.entries(w.nextApp()).map(([k, v]) => `--from-literal=${k}=${v}`));
			await until(async () => (await w.shown(alice)).app?.byHand, () => 'the app made by hand to show', 45_000);
			const first = (await w.shown(alice)).app!.name;
			if (kind === 'gitlab') await refused(w.setGitLabApp(alice, true), 'the GitLab application for gitlab.com comes from the deployment');
			else await refused(alice.settings.createGitHubApp({ organization: 'e2e', replace: true }), `the GitHub App ${first} comes from the deployment`);
			const app = section(await open(alice, `/settings#${kind}-app`), appName);
			await expect(app).toContainText('Set up by the deployment (the Secret ');
			await expect(app).toContainText('it is changed there, not here.');
			await expect(app.getByRole('button', { name: /^Replace the app/ })).toHaveCount(0);

			// Its connections are revoked with its own credentials.
			await w.connect(alice, 'alice');
			await kube('patch', 'secret', w.secret, '--type', 'merge', '-p', JSON.stringify({ stringData: w.nextApp() }));
			await until(
				async () => (await w.shown(alice)).app?.name !== first && forge.grants.every((g) => g.revoked),
				() => `the old app's connections to end: ${JSON.stringify(forge.grants)}`,
				45_000
			);
			expect((await w.shown(alice)).connection).toBeUndefined();
			expect(await w.stored(alice)).toEqual({});
		});

		test('connecting starts only from Banda’s own pages: another site can’t make a signed-in teammate reconnect', { tag: '@key' }, async ({ as, world, forge }) => {
			const w = await world(on);
			const alice = as('alice', w.api);
			await w.setUp(alice);
			const from = async (site: string) =>
				(await fetch(w.api.url + on.connect, { redirect: 'manual', headers: { 'X-Banda-User': alice.id, 'Sec-Fetch-Site': site } })).headers.get('location')!;
			for (const site of ['cross-site', 'same-site']) expect(await from(site)).toBe(`/settings?${kind}=cross-site#${kind}`);
			for (const site of ['same-origin', 'none']) expect(await from(site)).toMatch(new RegExp(`^${forge.url}/(login/)?oauth/authorize\\?`));
			// Coming back refused says why.
			const page = await open(alice, `/settings?${kind}=cross-site#${kind}`);
			await expect(section(page, 'Accounts').getByRole('status')).toContainText(`Another site tried to connect your ${name} account, so Banda didn’t. Start connecting from Settings.`);
		});
	});
}
