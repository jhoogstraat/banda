// A user's settings: the Claude login environment, secrets, the API key, the git identity, new threads' defaults,
// notifications, the theme and the section nav.
import { AuthMethod, AutoPushState, LoginState, SetupState } from '../src/lib/gen/banda/v1/banda_pb.js';
import type { Page } from '@playwright/test';
import { themes } from '../src/lib/themes.ts';
import { expect, getPod, json, kube, LoginAction, PermissionMode, refused, test, userHash, type User } from './fixtures.ts';

const loginState = async (u: User) => (await u.settings.getSettings({})).accounts[0]?.loginState;
test('login environment: logout and login in its terminal update the login state; it mounts only the Claude volume, and is gone once no terminal used it for LOGIN_IDLE_AFTER', async ({ as, startApi }) => {
	const api = await startApi();
	const alice = as('alice', api);
	expect(await alice.login(LoginAction.LOGOUT)).toContain('logged out');
	await expect.poll(() => loginState(alice)).toBe(LoginState.LOGGED_OUT);
	expect(await alice.login()).toContain('Login successful');
	await expect.poll(() => loginState(alice)).toBe(LoginState.LOGGED_IN);
	const pod = await getPod(`login-${userHash(alice.id)}`);
	expect(pod.spec.containers[0].envFrom).toBeUndefined();
	expect(pod.spec.volumes.filter((v: object) => 'secret' in v || 'persistentVolumeClaim' in v)).toHaveLength(1);

	await api.restart({ LOGIN_IDLE_AFTER: '1s', IDLE_SWEEP_EVERY: '1s' });
	await kube('wait', '--for=delete', `pod/login-${userHash(alice.id)}`, '--timeout=90s');
	expect(await alice.login()).toContain('Login successful'); // it starts again when needed
});

test('secrets: set, reserved and invalid names and subscription tokens refused, values never returned', { tag: '@key' }, async ({ as }) => {
	const alice = as('alice');
	const secret = `e2e-secret-${Date.now()}`;
	await alice.settings.setSecret({ name: 'E2E_SECRET', value: secret });
	for (const team of [false, true]) { // every name is in TestCheckSecretName, every token in TestCheckNotOAuth
		await refused(alice.settings.setSecret({ name: 'ANTHROPIC_API_KEY', value: 'x', team }), 'is reserved');
		await refused(alice.settings.setSecret({ name: 'lower', value: 'x', team }), 'a secret name is');
		await refused(alice.settings.setSecret({ name: 'E2E_OAUTH', value: 'sk-ant-oat01-e2e', team }), 'looks like a Claude subscription token');
	}
	await refused(alice.settings.setAuthMethod({ harness: 'claude', authMethod: AuthMethod.API_KEY, apiKey: 'sk-ant-ort01-e2e' }), 'looks like a Claude subscription token');
	const s = await alice.settings.getSettings({});
	expect(s.secrets.map((x) => x.name)).toContain('E2E_SECRET');
	expect(s.accounts[0].harness).toBe('claude');
	expect(json(s)).not.toContain(secret);
});

test('API key mode: the key reaches the environment and the login wait is skipped; switching back to the subscription applies when it resumes', async ({ as }) => {
	const u = as('keyed');
	const key = `key-e2e-secret-${Date.now()}`;
	await refused(u.settings.setAuthMethod({ harness: 'claude', authMethod: AuthMethod.API_KEY }), 'an API key is required');
	await u.settings.setAuthMethod({ harness: 'claude', authMethod: AuthMethod.API_KEY, apiKey: key });
	const s = await u.settings.getSettings({});
	expect(s.accounts[0].authMethod).toBe(AuthMethod.API_KEY);
	expect(s.accounts[0].apiKeySet).toBe(true);
	expect(json(s)).not.toContain(key);
	const t = await u.ready({ prompt: 'e2e: api key' });
	expect((await t.of('setupStep')).filter((x) => x.id === 'login' && x.state === SetupState.SKIPPED)).toHaveLength(1);
	expect(await t.terminal('echo key-${#ANTHROPIC_API_KEY}')).toContain(`key-${key.length}`);

	await test.step('switching back to the subscription applies when the environment resumes', async () => {
		await u.subscription();
		await t.snooze();
		await t.podGone();
		await t.say('wake up');
		expect(await t.terminal('echo key-${ANTHROPIC_API_KEY:-none}')).toContain('key-none');
	});
});

test('git identity: set in Settings, it is who commits in the sandbox are by; empty uses the sign-in’s; bad ones refused', async ({ as }) => {
	const alice = as('alice');
	expect((await alice.settings.getSettings({})).gitIdentity).toMatchObject({ name: '', email: '', signInName: alice.id });
	await refused(alice.settings.updateMe({ gitIdentity: { name: 'Alice <x>', email: '' } }), "can't contain");
	await refused(alice.settings.updateMe({ gitIdentity: { name: '', email: 'no-at-sign' } }), "isn't an email address");

	const page = await alice.page();
	await page.goto('/settings#git');
	const git = page.getByRole('region', { name: 'Git identity' });
	await expect(git.getByText(`${alice.id} <banda@localhost>`)).toBeVisible(); // dev auth: no email
	await git.getByLabel('Name').fill('Alice Example');
	await git.getByLabel('Email').fill('alice@example.com');
	await git.getByRole('button', { name: 'Save' }).click();
	await expect(git.getByText('Alice Example <alice@example.com>')).toBeVisible();

	const t = await alice.create({ prompt: 'e2e: commit a file' });
	await t.waitFor('pushed', (i) => i.autoPush === AutoPushState.PUSHED, 150_000);
	expect(await t.origin(`log -1 --format=%an/%ae/%cn/%ce ${(await t.get()).branch}`)).toContain(
		'Alice Example/alice@example.com/Alice Example/alice@example.com'
	);
});

test('defaults for new threads: set in Settings, the composer starts with them and threads that don’t say get them', async ({ as }) => {
	const alice = as('alice');
	const page = await alice.page();
	await page.goto('/settings#defaults');
	const defaults = page.getByRole('region', { name: 'New threads' });
	await defaults.getByLabel('Model').selectOption('claude-sonnet-5-6');
	await expect.poll(async () => (await alice.settings.getSettings({})).threadDefaults?.model).toBe('claude-sonnet-5-6');
	await defaults.getByLabel('Effort').selectOption('low');
	await expect.poll(async () => (await alice.settings.getSettings({})).threadDefaults?.effort).toBe('low');
	await defaults.getByLabel('Permissions').selectOption('Plan');
	await expect
		.poll(async () => (await alice.settings.getSettings({})).threadDefaults)
		.toMatchObject({ model: 'claude-sonnet-5-6', effort: 'low', permissionMode: PermissionMode.PLAN });

	await page.goto('/');
	await page.getByRole('button', { name: 'Options' }).click();
	for (const name of ['Model: claude-sonnet-5-6', 'Effort: low', 'Permissions: Plan']) await expect(page.getByRole('button', { name })).toBeVisible();

	const t = await alice.create({ prompt: 'e2e' });
	expect(await t.get()).toMatchObject({ model: 'claude-sonnet-5-6', effort: 'low', permissionMode: PermissionMode.PLAN });
});

test('defaults: quick changes build on each other while Settings reloads slowly', async ({ as }) => {
	const alice = as('alice');
	const page = await alice.page();
	await page.goto('/settings#defaults');
	const defaults = page.getByRole('region', { name: 'New threads' });
	await expect(defaults.getByLabel('Model')).toHaveValue('claude-opus-5-6');
	// Each save reloads Settings; a slow reload used to leave the next change building on the old values.
	await page.route('**/banda.v1.SettingsService/GetSettings', async (r) => {
		await new Promise((done) => setTimeout(done, 1500));
		await r.continue().catch(() => {});
	});
	const saved = () => page.waitForResponse('**/banda.v1.SettingsService/UpdateMe');
	await Promise.all([saved(), defaults.getByLabel('Model').selectOption('claude-sonnet-5-6')]);
	await Promise.all([saved(), defaults.getByLabel('Effort').selectOption('low')]);
	await Promise.all([saved(), defaults.getByLabel('Permissions').selectOption('Plan')]);
	expect((await alice.settings.getSettings({})).threadDefaults).toMatchObject({ model: 'claude-sonnet-5-6', effort: 'low', permissionMode: PermissionMode.PLAN });
	await expect(defaults.getByLabel('Model')).toHaveValue('claude-sonnet-5-6');
	await expect(defaults.getByLabel('Effort')).toHaveValue('low');
	// Once saved, the page shows the server's values again: a change made elsewhere shows at the next reload.
	await page.unroute('**/banda.v1.SettingsService/GetSettings');
	await alice.defaults({ model: 'claude-opus-4', effort: 'low', permissionMode: PermissionMode.PLAN, profile: 'engineer' });
	await defaults.locator('input[type=radio]:not(:checked)').first().check(); // saving the profile reloads
	await expect(defaults.getByLabel('Model')).toHaveValue('claude-opus-4'); // no longer offered, still theirs
});

/** The browser's Notification, recorded: asks once, then shows. */
// Page notifications, also those the service worker shows for the page; `throws` like Chrome on Android, whose
// `new Notification` throws (and here showNotification too).
const stubNotification = (page: Page, throws = false) =>
	page.addInitScript((throws) => {
		const w = window as unknown as { shown: string[]; Notification: unknown };
		w.shown = [];
		const show = (title: string) => {
			if (throws) throw new TypeError('Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.');
			w.shown.push(title);
		};
		w.Notification = class {
			static permission = throws ? 'granted' : 'default';
			static async requestPermission() {
				return (this.permission = 'granted');
			}
			constructor(title: string) {
				show(title);
			}
			close() {}
		};
		ServiceWorkerRegistration.prototype.showNotification = async (title: string) => show(title);
	}, throws);

test('notifications: the section enables them and turns a kind off in this browser', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const page = await alice.page();
	await stubNotification(page);
	const shown = () => page.evaluate(() => (window as unknown as { shown: string[] }).shown);
	await page.goto('/settings#notifications');
	const section = page.getByRole('region', { name: 'Notifications' });
	await expect(section.getByText('Off: the browser hasn’t been asked yet.')).toBeVisible();
	await section.getByRole('button', { name: 'Enable' }).click();
	await expect(section.getByText('On in this browser.')).toBeVisible();

	// Push doesn't reach this browser (its Notification is a stub), so finishes start on too.
	await expect(section.getByText('Only while Banda is open:')).toBeVisible();
	const finishes = section.getByRole('checkbox', { name: /My agent finishes/ });
	await expect(finishes).toBeChecked();

	const t = await alice.create({ prompt: 'e2e' });
	await expect.poll(shown, { timeout: 90_000 }).toContain('Your agent finished');
	await finishes.uncheck();
	await t.say('again');
	// A mention, which still notifies, shows the finished turn has reached the page too.
	const b = await bob.seed();
	await b.send(`@${alice.id} look`, { mentionedUserIds: [alice.id] });
	await expect.poll(shown).toContain(`You were mentioned in ${bob.id}'s thread`);
	expect((await shown()).filter((s) => s === 'Your agent finished')).toHaveLength(1);
});

test('notifications: one that throws, as on Chrome for Android, doesn’t stop the sidebar', async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const t = await alice.seed({ prompt: 'e2e: android' });
	const page = await alice.page();
	await stubNotification(page, true);
	await page.goto('/');
	await expect(page.getByRole('region', { name: 'Ready' }).getByRole('link', { name: /e2e: android/ })).toBeVisible();
	// The mention notifies, which throws: the sidebar shows it all the same, and keeps following.
	const b = await bob.seed({ prompt: 'e2e: mentions alice' });
	await b.send(`@${alice.id} look`, { mentionedUserIds: [alice.id] });
	await expect(page.getByRole('region', { name: 'Mentioned' }).getByRole('link', { name: /e2e: mentions alice/ })).toBeVisible();
	await t.update({ title: 'e2e: renamed' });
	await expect(page.getByRole('region', { name: 'Ready' }).getByRole('link', { name: /e2e: renamed/ })).toBeVisible();
});

test('appearance: the theme persists in this browser, is on <html> before the app loads, and fetches only its own fonts', async ({ as }) => {
	const page = await as('alice').page();
	await page.goto('/settings#appearance');
	const html = page.locator('html');
	const section = page.getByRole('region', { name: 'Appearance' });
	const radio = (name: string) => section.getByRole('radio', { name, exact: true });
	const font = () => page.evaluate(() => getComputedStyle(document.body).fontFamily);
	await expect(radio('Highlighter')).toBeChecked();
	await expect(html).toHaveAttribute('data-theme', '');
	expect(await font()).toContain('Schibsted');

	await radio('Logbook').check();
	await expect(html).toHaveAttribute('data-theme', 'logbook');
	expect(await font()).toContain('Instrument Sans');
	await expect(radio('Dark')).toBeChecked(); // the mode is its own choice
	await expect(html).toHaveClass(/dark/);
	await page.reload();
	await expect(radio('Logbook')).toBeChecked();
	await expect(html).toHaveAttribute('data-theme', 'logbook');

	// Without the app's code only app.html can have set it.
	await page.route('**/_app/**', (route) => route.abort());
	await page.reload();
	await expect(html).toHaveAttribute('data-theme', 'logbook');
	await page.unroute('**/_app/**');

	await page.reload();
	const loaded = () => page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family).join());
	await expect.poll(loaded).toContain('Instrument Sans');
	expect(await loaded()).not.toMatch(/Schibsted|Figtree/);

	await radio('Common room').check();
	await expect(html).toHaveAttribute('data-theme', 'common-room');
	expect(await font()).toContain('Figtree');
	await radio('Highlighter').check();
	await expect(html).toHaveAttribute('data-theme', '');
	expect(await font()).toContain('Schibsted');

	// A name a later version dropped looks like the default.
	await page.evaluate(() => localStorage.setItem('mode-watcher-theme', 'an-old-theme'));
	await page.reload();
	await expect(radio('Highlighter')).toBeChecked();
	expect(await font()).toContain('Schibsted');
});

test('appearance: dark by default, Light and System persist in this browser; the browser bar follows theme and mode with no reload', async ({ as }) => {
	const page = await as('alice').page({ colorScheme: 'light' });
	await page.goto('/settings#appearance');
	const [html, bar] = [page.locator('html'), page.locator('meta[name=theme-color]')];
	const radio = (name: string) => page.getByRole('region', { name: 'Appearance' }).getByRole('radio', { name, exact: true });
	await expect(radio('Dark')).toBeChecked();
	await expect(html).toHaveClass(/dark/);

	for (const [name, mode] of [['Dark', 'dark'], ['Light', 'light']] as const) {
		await radio(name).check();
		for (const t of [...themes, ...themes]) {
			await radio(t.label).check();
			await expect(bar).toHaveAttribute('content', t.colors[mode]);
		}
	}
	await page.reload();
	await expect(radio('Light')).toBeChecked();
	await expect(html).not.toHaveClass(/dark/);
	await expect(bar).toHaveAttribute('content', themes.at(-1)!.colors.light);

	await test.step('a dot that waits for a person is outlined on a light page, where Highlighter’s yellow barely shows', async () => {
		await radio('Highlighter').check();
		const ring = await page.evaluate(() => {
			const dot = document.body.appendChild(document.createElement('span'));
			dot.className = 'attention-dot';
			return getComputedStyle(dot).boxShadow;
		});
		expect(ring).toMatch(/1px/); // Tailwind's ring: a shadow with 1px of spread
		expect(ring).not.toMatch(/\/ 0\.3/); // in the foreground, not the faint yellow of the dark page
	});

	await page.emulateMedia({ colorScheme: 'dark' });
	await radio('System').check();
	await expect(html).toHaveClass(/dark/);
});

test('the section nav links to every section; the shortcuts are listed', async ({ as }) => {
	const page = await as('alice').page();
	await page.goto('/settings');
	const nav = page.getByRole('navigation', { name: 'Settings sections' });
	for (const id of ['claude', 'accounts', 'git', 'defaults', 'secrets', 'phones', 'github-app', 'gitlab-app', 'team-secrets', 'workload-identity', 'notifications', 'appearance', 'shortcuts']) {
		await expect(nav.locator(`a[href="#${id}"]`)).toHaveCount(1);
		await expect(page.locator(`section#${id}`)).toHaveCount(1);
	}
	// Grouped: what is mine, what the team shares and what this browser keeps, in the nav and on the page.
	await expect(nav.getByRole('list', { name: 'You' }).getByRole('link')).toHaveText(['Claude Code', 'Accounts', 'Git identity', 'New threads', 'Secrets', 'Phones']);
	await expect(nav.getByRole('list', { name: 'Team' }).getByRole('link')).toHaveText(['GitHub App', 'GitLab', 'Team secrets', 'Workload identity']);
	await expect(nav.getByRole('list', { name: 'This browser' }).getByRole('link')).toHaveText(['Notifications', 'Appearance', 'Keyboard shortcuts']);
	await expect(page.getByRole('heading', { level: 2, name: 'Team' })).toBeVisible();
	await expect(page.getByText('Shared by everyone: a change here applies to every teammate.')).toBeVisible();
	// It marks the section in view, following clicks and scrolling.
	const current = nav.locator('a[aria-current="location"]');
	await expect(current).toHaveText('Claude Code');
	await nav.getByRole('link', { name: 'Notifications' }).click();
	await expect(current).toHaveText('Notifications');
	await nav.getByRole('link', { name: 'Keyboard shortcuts' }).click();
	const shortcuts = page.getByRole('region', { name: 'Keyboard shortcuts' });
	await expect(shortcuts).toBeInViewport();
	await expect(shortcuts.getByText('Command palette')).toBeVisible();
	await expect(current).toHaveText('Keyboard shortcuts');
	await page.locator('section#git').evaluate((s) => s.scrollIntoView());
	await expect(current).toHaveText('Git identity');
});

test('the account menu’s "Enable notifications" asks the browser once, then links to the settings', async ({ as }) => {
	const page = await as('alice').page();
	await stubNotification(page);
	await page.goto('/');
	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('menuitem', { name: 'Enable notifications' }).click();
	await expect.poll(() => page.evaluate(() => Notification.permission)).toBe('granted');
	await page.getByRole('button', { name: 'Account' }).click();
	await expect(page.getByRole('menuitem', { name: 'Enable notifications' })).toHaveCount(0);
	await page.getByRole('menuitem', { name: 'Notifications' }).click();
	await expect(page).toHaveURL(/\/settings#notifications$/);
	await expect(page.getByRole('region', { name: 'Notifications' }).getByText('On in this browser.')).toBeVisible();
});
