// The phone app's sign-in (internal/api/appsession.go, docs/mobile.md): the confirm page /app, the code it hands
// the app, the app's bearer token and its end. The app itself is played by plain requests. The journey runs through
// Dex; the rest with dev auth, whose X-Banda-User header stands for a browser's session.
import { createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { readFile } from 'node:fs/promises';
import { SettingsService, ThreadService, UserService } from '../src/lib/gen/banda/v1/banda_pb.js';
import { API, API_LOG, contractHeader, expect, listen, OIDC_API, refused, runnerToken, sql, test, until, type User } from './fixtures.ts';
import { exchange, pkce, signInApp } from './app.ts';
import { signIn } from './signin.ts';

/** What the app calls the API with: its token, and any headers the phone's networking adds. */
function app(api: string, token: string, headers: Record<string, string> = {}) {
	const as: Interceptor = (next) => (req) => {
		for (const [k, v] of Object.entries({ Authorization: `Bearer ${token}`, ...contractHeader, ...headers })) req.header.set(k, v);
		return next(req);
	};
	const transport = createConnectTransport({ baseUrl: api, interceptors: [as] });
	return { threads: createClient(ThreadService, transport), users: createClient(UserService, transport), settings: createClient(SettingsService, transport) };
}

/** The address of the page the app opens, for a redirect. */
const appPage = (challenge: string, redirect = 'banda://signin', device = 'Test iPhone') => `/app?${new URLSearchParams({ challenge, redirect, device })}`;

test('app: signed out, the app’s link goes through sign-in to the question; Continue signs the phone in, Settings signs it out', { tag: '@key' }, async ({ browser }) => {
	const { verifier, challenge } = pkce();
	const link = appPage(challenge, 'exp://192.168.0.30:8081/--/signin', 'Carol’s iPhone');
	const page = await signIn(browser, 'carol', link); // from Banda's sign-in page, and back with the whole query
	await expect(page.getByRole('heading', { name: 'Sign in to the Banda app on Carol’s iPhone as carol?' })).toBeVisible();
	await expect(page.getByText('exp://192.168.0.30:8081/--/signin')).toBeVisible();
	await expect(page.getByRole('navigation')).toHaveCount(0);

	const [answer] = await Promise.all([page.waitForResponse('**/AppAuthorize'), page.getByRole('button', { name: 'Continue' }).click()]);
	const url = new URL(((await answer.json()) as { url: string }).url);
	expect(url.href).toMatch(/^exp:\/\/192\.168\.0\.30:8081\/--\/signin\?code=[A-Z2-7]{26}$/);
	await expect(page.getByRole('status')).toContainText('Confirmed.');

	const r = await exchange(OIDC_API, url.searchParams.get('code')!, verifier);
	expect(r.status, await r.clone().text()).toBe(200);
	expect(r.headers.get('cache-control')).toBe('no-store');
	const { token, id, user, expires } = (await r.json()) as { token: string; id: string; user: string; expires: string };
	expect(token).toMatch(/^banda_app_[A-Z2-7]{26}$/);
	const days = (Date.parse(expires) - Date.now()) / 86_400_000;
	expect(days).toBeGreaterThan(29.9);
	expect(days).toBeLessThanOrEqual(30);

	const phone = app(OIDC_API, token);
	expect((await phone.users.me({})).user).toMatchObject({ id: user, name: 'carol', email: 'carol@example.com' });
	await phone.threads.listThreads({});
	await phone.settings.getSettings({});
	const upload = await fetch(`${OIDC_API}/files?name=a.txt`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' }, body: 'hello' });
	expect(upload.status).toBe(200);
	const file = `${OIDC_API}/files/${((await upload.json()) as { id: string }).id}`;
	expect(await fetch(file, { headers: { Authorization: `Bearer ${token}` } }).then((f) => f.text())).toBe('hello');
	expect((await phone.users.listAppSessions({})).sessions.find((s) => s.current)).toMatchObject({ id, device: 'Carol’s iPhone' });

	// The token decides alone: another person's cookie doesn't change who calls, and a good one doesn't rescue a bad token.
	const cookie = async (user: string) => {
		const p = user === 'carol' ? page : await signIn(browser, user);
		return (await p.context().cookies()).filter((c) => c.name === 'banda_session').map((c) => `${c.name}=${c.value}`).join();
	};
	const [bob, carol] = [await cookie('bob'), await cookie('carol')];
	expect((await app(OIDC_API, token, { Cookie: bob }).users.me({})).user?.name).toBe('carol');
	// A proxy in front of Banda may send a bearer token of its own with a browser's calls: the cookie decides those.
	expect((await app(OIDC_API, 'eyJhbGciOi.proxy', { Cookie: carol }).users.me({})).user?.name).toBe('carol');
	for (const bad of [`${token}x`, 'banda_app_']) {
		await refused(app(OIDC_API, bad, { Cookie: carol }).users.me({}), 'unauthenticated', bad);
		expect((await fetch(file, { headers: { Authorization: `Bearer ${bad}`, Cookie: carol } })).status, bad).toBe(401);
	}

	// Settings lists the phone; signing it out ends the token and its open stream.
	const inbox = listen((signal) => phone.threads.watchThreads({}, { signal }));
	await inbox.until(() => true, 'the first list');
	await page.goto('/settings#phones');
	const phones = page.getByRole('region', { name: 'Phones' });
	await expect(phones.getByText('Carol’s iPhone').first()).toBeVisible();
	await phones.getByRole('button', { name: 'Sign out Carol’s iPhone' }).first().click();
	await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
	await expect.poll(() => inbox.ended()).toContain('unauthenticated');
	await refused(phone.users.me({}), 'unauthenticated');
	expect((await fetch(file, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
});

test('app: a code works once and only with its verifier, and a wrong one uses it up', { tag: '@key' }, async ({ as }) => {
	const alice = as('alice');
	const authorize = async () => {
		const p = pkce();
		const { url } = await alice.users.appAuthorize({ challenge: p.challenge, redirect: 'banda://signin', device: 'x' });
		return { ...p, code: new URL(url).searchParams.get('code')! };
	};
	const [a, b] = [await authorize(), await authorize()];
	const wrong = await exchange(API, a.code, b.verifier);
	expect(wrong.status).toBe(400);
	const expired = 'this sign-in expired or was used already: sign in again from the app\n';
	expect(await wrong.text()).toBe(expired);
	expect((await exchange(API, a.code, a.verifier)).status).toBe(400); // used up

	const first = await exchange(API, b.code, b.verifier);
	expect(first.status).toBe(200);
	const again = await exchange(API, b.code, b.verifier);
	expect(again.status).toBe(400);
	expect(await again.text()).toBe(expired);
	expect((await alice.users.listAppSessions({})).sessions).toHaveLength(1);

	// Neither the log nor the database holds what signs in.
	const { token } = (await first.json()) as { token: string };
	const log = await readFile(API_LOG, 'utf8');
	for (const secret of [a.code, a.verifier, b.code, b.verifier, token]) expect(log).not.toContain(secret);
	expect(await sql(`select row_to_json(a) from app_sessions a where user_id = '${alice.id}'`)).not.toContain(token);
	expect(log).toContain(`app sign-in with a wrong verifier user=${alice.id}`);
});

test('app: only a browser signs the app in, and only Banda’s own page', { tag: '@key' }, async ({ as }) => {
	const alice = as('alice');
	const { token } = await signInApp(alice);
	const { challenge } = pkce();
	await refused(app(API, token).users.appAuthorize({ challenge, redirect: 'banda://signin', device: 'x' }), 'permission_denied');
	const post = (headers: Record<string, string>) =>
		fetch(`${API}/banda.v1.UserService/AppAuthorize`, {
			method: 'POST',
			headers: { 'X-Banda-User': alice.id, 'Content-Type': 'application/json', ...contractHeader, ...headers },
			body: JSON.stringify({ challenge, redirect: 'banda://signin', device: 'x' })
		}).then((r) => r.status);
	for (const site of ['cross-site', 'same-site']) expect(await post({ 'Sec-Fetch-Site': site }), site).toBe(403);
	expect(await post({ 'Content-Type': 'text/plain' })).toBe(415); // what a page elsewhere can send without a preflight
	expect(await post({ 'Sec-Fetch-Site': 'same-origin' })).toBe(200);
});

test('app: a sign-in goes to the app or a private network, nowhere else; the page says so and what to do', async ({ as, startApi }) => {
	const alice = as('alice');
	const { challenge } = pkce();
	const authorize = (u: User, redirect: string) => u.users.appAuthorize({ challenge, redirect, device: 'x' });
	const tunnel = 'exp://abc-anonymous-8081.exp.direct/--/signin';
	// Every form is in TestAppRedirect; these are the ones that matter most.
	for (const bad of ['https://evil.example/', 'exp://evil.example/--/signin', 'exp://192.168.0.30@evil.example/--/signin', 'javascript:alert(1)', tunnel, ''])
		await refused(authorize(alice, bad), 'invalid_argument', bad);
	await refused(alice.users.appAuthorize({ challenge: 'short', redirect: 'banda://signin', device: 'x' }), 'invalid_argument');

	// The published app in Expo Go on Android: this project's address (mobile/app.json) and nobody else's.
	const { expo } = JSON.parse(await readFile(new URL('../../mobile/app.json', import.meta.url), 'utf8')) as { expo: { extra: { eas: { projectId: string } } } };
	const published = (project: string) => `exp://u.expo.dev/${project}/--/signin?channel-name=production`;
	const project = expo.extra.eas.projectId;
	expect((await authorize(alice, published(project))).url).toMatch(/^exp:\/\/u\.expo\.dev\/[0-9a-f-]{36}\/--\/signin\?channel-name=production&code=\w+$/);
	await refused(authorize(alice, published(crypto.randomUUID())), 'invalid_argument');

	const page = await alice.page();
	await page.goto(appPage(challenge, 'exp://evil.example/--/signin'));
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByRole('alert')).toHaveText("Banda doesn't send sign-ins to that address");
	await expect(page.getByText('exp://evil.example/--/signin')).toBeVisible();
	await expect(page.getByText('If someone sent you this link, close the page')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);

	await page.goto('/app');
	await expect(page.getByRole('alert')).toHaveText('This link is incomplete, so nothing was signed in.');

	let asked = 0;
	page.on('request', (r) => void (r.url().includes('AppAuthorize') && asked++));
	await page.goto(appPage(challenge));
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('status')).toHaveText('Nothing was signed in. You can close this page.');
	expect(asked).toBe(0);

	// The team's own Expo addresses, exactly as set.
	const api = await startApi({ APP_REDIRECTS: `${tunnel}, exp://u.expo.dev/update/1?channel-name=main` });
	const bob = as('bob', api);
	expect((await authorize(bob, tunnel)).url).toMatch(/^exp:\/\/abc-anonymous-8081\.exp\.direct\/--\/signin\?code=\w+$/);
	expect((await authorize(bob, 'exp://u.expo.dev/update/1?channel-name=main')).url).toMatch(/^exp:\/\/u\.expo\.dev\/update\/1\?channel-name=main&code=\w+$/);
	await refused(authorize(bob, 'exp://u.expo.dev/update/2'), 'invalid_argument');
});

test('app: a session is its owner’s to end; ending or expiring cuts its streams, and only its own', { tag: '@key' }, async ({ as }) => {
	const [alice, bob] = [as('alice'), as('bob')];
	const [one, two] = [await signInApp(alice, 'one'), await signInApp(alice, 'two')];
	const [a, b] = [app(API, one.token), app(API, two.token)];
	expect((await alice.users.listAppSessions({})).sessions.map((s) => [s.device, s.current])).toEqual([['two', false], ['one', false]]);
	expect((await b.users.listAppSessions({})).sessions.filter((s) => s.current).map((s) => s.id)).toEqual([two.id]);
	expect((await bob.users.listAppSessions({})).sessions).toEqual([]);
	await refused(bob.users.revokeAppSession({ id: one.id }), 'not_found');

	const streams = [a, b].map((p) => listen((signal) => p.threads.watchThreads({ team: true }, { signal })));
	for (const s of streams) await s.until(() => true, 'the first list');
	await a.users.revokeAppSession({ id: one.id }); // the app signs itself out, and hears that it worked
	await expect.poll(() => streams[0].ended()).toContain('unauthenticated');
	await refused(a.users.me({}), 'unauthenticated');
	await b.users.me({});
	expect(streams[1].ended()).toBe('');

	// Expiry, brought forward: a stream opened before it ends with it, and the row goes with the next sweep.
	await sql(`update app_sessions set expires_at = now() + interval '5 seconds' where id = '${two.id}'`);
	const last = listen((signal) => b.threads.watchThreads({}, { signal }));
	await last.until(() => true, 'the first list');
	await expect.poll(() => last.ended(), { timeout: 15_000 }).toContain('unauthenticated');
	await refused(b.users.me({}), 'unauthenticated');
	await expect.poll(() => sql(`select count(*) from app_sessions where user_id = '${alice.id}'`)).toBe('0');
	streams.forEach((s) => s.stop());
});

test('app: its token is no runner’s, and a runner’s is no app’s', { tag: '@key' }, async ({ as }) => {
	const alice = as('alice');
	const t = await alice.ready();
	const runner = await runnerToken(t.pod);
	expect(runner).not.toBe('');
	// Asked with real sign-in: the dev one takes whoever has no credentials for "dev".
	await refused(app(OIDC_API, runner).users.me({}), 'unauthenticated');
	expect((await fetch(`${OIDC_API}/files/x`, { headers: { Authorization: `Bearer ${runner}` } })).status).toBe(401);
	const { token } = await signInApp(alice);
	const mcp = (bearer: string) =>
		fetch(`${API}/mcp`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${bearer}`, 'X-Banda-Thread': t.id, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
		}).then((r) => r.status);
	expect(await mcp(token)).toBe(401);
	expect(await mcp(runner)).toBe(200);
	// The app does what its owner may: the runner still works for the turn it starts.
	const phone = app(API, token);
	await t.turn(() => phone.threads.sendMessage({ threadId: t.id, message: { text: 'from the phone e2e-echo' } }));
	expect((await t.prompts()).at(-1)).toContain('from the phone');
	await until(async () => (await phone.threads.getThread({ threadId: t.id })).ownerId === alice.id, () => 'the app reads the thread');
});
