// Web push (internal/api/push.go): alerts reach browsers with no Banda tab in use, through a fake push service
// (push.ts) in place of the browsers' real ones. Real delivery (FCM, Mozilla, Apple) is checked by hand (todo.md).
import { readFile } from 'node:fs/promises';
import { createPrivateKey } from 'node:crypto';
import { API, contractHeader, exists, expect, kube, PermissionDecision, PermissionMode, refused, sql, Status, test, type Api, type Thread, type User } from './fixtures.ts';
import type { Page } from '@playwright/test';
import { signInApp } from './app.ts';
import { FakePush, type Device } from './push.ts';

// Chromium's new headless: the default headless shell denies notifications whatever the permission.
test.use({ channel: 'chromium' });

/** A fake push service and an API of the test's own that pushes there. */
async function setup(startApi: (env: Record<string, string>) => Promise<Api>, env = {}) {
	const push = await new FakePush().start();
	const api = await startApi({ TEST_PUSH_URL: push.url, ...env });
	return { push, api };
}

const titles = (push: FakePush, d: Device) => push.to(d).map((p) => p.message.title);

/** A thread of u's whose agent asks before running a command. */
async function asking(u: User, prompt = 'e2e: push') {
	const t = await u.ready({ prompt });
	await t.update({ permissionMode: PermissionMode.ASK });
	return t;
}
test('push: alerts reach a closed browser with the action and the title only, encrypted and signed for', { tag: '@key' }, async ({ startApi, as }) => {
	const { push, api } = await setup(startApi);
	const [alice, bob] = [as('alice', api), as('bob', api)];
	const { pushKey } = await alice.users.me({});
	expect(pushKey).toHaveLength(65);
	push.signedBy(pushKey, api.url);
	const [all, mentions] = [push.device(), push.device()];
	await alice.threads.pushSubscribe(all.subscription());
	await alice.threads.pushSubscribe(mentions.subscription(['mention']));

	const t = await alice.create({ prompt: 'e2e: push\nprivate detail of the prompt' });
	await expect.poll(() => push.to(all).map((p) => p.message), { timeout: 90_000 }).toEqual([
		{ title: 'Your agent finished', body: 'e2e: push', href: `/t/${t.id}`, kind: 'done' }
	]);
	const [finished] = push.to(all);
	expect(finished.headers).toMatchObject({ urgency: 'normal', ttl: '86400', 'content-encoding': 'aes128gcm' });
	expect(finished.headers.topic).toMatch(/^[A-Za-z0-9_-]{32}$/);

	await t.update({ permissionMode: PermissionMode.ASK });
	await t.asks('e2e-ask');
	await expect.poll(() => titles(push, all)).toContain('Your agent asks to use Bash');
	expect(push.to(all).at(-1)!.headers.urgency).toBe('high');

	const b = await bob.create({ prompt: 'e2e' });
	await b.send(`@${alice.id} look`, { mentionedUserIds: [alice.id] });
	await expect.poll(() => titles(push, mentions)).toEqual([`You were mentioned in ${bob.id}'s thread`]);

	// What the push service sees: no prompt, no thread id, no title; what the API logs: no endpoint.
	expect(push.refused).toEqual([]);
	for (const p of push.pushed) expect(JSON.stringify({ h: p.headers, b: p.body.toString('latin1') })).not.toMatch(/private detail|e2e: push|look/);
	expect(push.pushed.flatMap((p) => JSON.stringify(p.message))).not.toContain('private detail');
	const log = await readFile(api.log, 'utf8');
	expect(log).not.toContain(all.endpoint.split('/').at(-1));
	push.stop();
});

test('push: a tab in use elsewhere, or one that went without a word, silences nothing', { tag: '@key' }, async ({ startApi, as }) => {
	const { push, api } = await setup(startApi);
	const alice = as('alice', api);
	push.signedBy((await alice.users.me({})).pushKey, api.url);
	const [laptop, phone] = [push.device(), push.device()];
	await alice.threads.pushSubscribe(laptop.subscription(['asks']));
	await alice.threads.pushSubscribe(phone.subscription(['asks']));
	const t = await asking(alice);
	const once = 'Your agent asks to use Bash';

	await alice.threads.reportActive({ tab: laptop.endpoint, path: '/' });
	const id = await t.asks('e2e-ask');
	for (const d of [laptop, phone]) await expect.poll(() => titles(push, d)).toEqual([once]);
	await t.answer(id, PermissionDecision.ALLOW);
	await t.waitForStatus(Status.AWAITING_INPUT);

	// The browser crashed on the thread's page: it was in use a moment ago, and never said it is gone.
	await alice.threads.reportActive({ tab: laptop.endpoint, path: `/t/${t.id}` });
	await t.asks('e2e-ask');
	for (const d of [laptop, phone]) await expect.poll(() => titles(push, d), { timeout: 15_000 }).toEqual([once, once]);
	push.stop();
});

test('push: an alert for the page in use waits a while, then goes out only if it still waits, untouched', async ({ startApi, as }) => {
	const { push, api } = await setup(startApi, { TEST_PUSH_WAIT: '10s' });
	const alice = as('alice', api);
	push.signedBy((await alice.users.me({})).pushKey, api.url);
	const phone = push.device();
	await alice.threads.pushSubscribe(phone.subscription(['asks']));
	const [left, answered] = await Promise.all([asking(alice, 'e2e: left'), asking(alice, 'e2e: answered')]);
	const open = async (t: Thread, title: string) => {
		const page = await alice.page();
		const reported = page.waitForResponse('**/ReportActive');
		await page.goto(`/t/${t.id}`);
		await page.getByRole('heading', { name: title }).first().click();
		await reported;
	};
	await open(left, 'e2e: left');
	await open(answered, 'e2e: answered');
	for (const t of [left, answered]) await alice.threads.reportActive({ tab: t.id, path: `/t/${t.id}` }); // again: opening both took a while
	const [, id] = await Promise.all([left.asks('e2e-ask'), answered.asks('e2e-ask')]);
	await answered.answer(id, PermissionDecision.ALLOW);
	expect(push.to(phone)).toEqual([]);
	await expect.poll(() => push.to(phone).map((p) => p.message.body)).toEqual(['e2e: left']);
	await new Promise((r) => setTimeout(r, 2000)); // the other would have come with it
	expect(push.to(phone).map((p) => p.message.body)).toEqual(['e2e: left']);
	push.stop();
});

test('push: a push service that is busy is tried again', async ({ startApi, as }) => {
	const { push, api } = await setup(startApi, { TEST_PUSH_WAIT: '2s' });
	const alice = as('alice', api);
	push.signedBy((await alice.users.me({})).pushKey, api.url);
	const phone = push.device();
	const path = new URL(phone.endpoint).pathname;
	push.status[path] = 503;
	await alice.threads.pushSubscribe(phone.subscription());
	await alice.create({ prompt: 'e2e: push' });
	await expect.poll(() => readFile(api.log, 'utf8'), { timeout: 90_000 }).toContain('503');
	delete push.status[path];
	await expect.poll(() => titles(push, phone), { timeout: 25_000 }).toEqual(['Your agent finished']);
	push.stop();
});

/** Calls ThreadService with an app's token; the API's answer. */
const phoneCall = (api: Api, token: string, method: string, body: object) =>
	fetch(`${api.url}/banda.v1.ThreadService/${method}`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...contractHeader },
		body: JSON.stringify(body)
	}).then(async (r) => ({ status: r.status, text: await r.text() }));

test('push: a signed-in phone gets alerts through Expo, until it is signed out or gone', { tag: '@key' }, async ({ startApi, as }) => {
	const push = await new FakePush().start();
	const api = await startApi({ TEST_PUSH_URL: push.url, EXPO_PUSH: '1', TEST_PUSH_WAIT: '3s' });
	const alice = as('alice', api);
	push.signedBy((await alice.users.me({})).pushKey, api.url);
	expect((await alice.users.me({})).expoPush).toBe(true);
	const [here, away, gone] = [await signInApp(alice, 'here'), await signInApp(alice, 'away'), await signInApp(alice, 'gone')];
	const [phone, lost, dead] = [push.phone(), push.phone(), push.phone()];
	const kinds = ['asks', 'done', 'mention', 'login'];
	const subscribe = (token: string, endpoint: string, more = {}) => phoneCall(api, token, 'PushSubscribe', { endpoint, kinds, ...more });
	const rows = () => sql(`select endpoint from push_subscriptions where user_id = '${alice.id}' order by created_at`, api.db).then((s) => s.split('\n').filter(Boolean));

	// Only the app's own session, and only a token.
	await refused(alice.threads.pushSubscribe({ endpoint: phone, kinds }), 'permission_denied');
	for (const bad of ['ExponentPushToken[]', `${phone}x`, `ExponentPushToken[${'a'.repeat(500)}]`, 'https://exp.host/x']) expect((await subscribe(here.token, bad)).status, bad).toBe(400);
	expect((await subscribe(here.token, phone, { auth: 'AAAA' })).status).toBe(400);
	// A phone's new token takes the place of its old one.
	for (const [s, t] of [[here, push.phone()], [here, phone], [away, lost], [gone, dead]] as const) expect((await subscribe(s.token, t)).status).toBe(200);
	expect(await rows()).toEqual([phone, lost, dead]);

	await alice.users.revokeAppSession({ id: away.id });
	expect(await rows()).toEqual([phone, dead]);
	push.tickets[dead] = 'DeviceNotRegistered';

	const test = await phoneCall(api, here.token, 'PushTest', { endpoint: phone });
	expect(test.status, test.text).toBe(200);
	expect(push.phoned.map((m) => m.title)).toEqual(['Notifications work']);

	const t = await alice.create({ prompt: 'e2e: push\nprivate detail of the prompt' });
	await expect.poll(() => push.phoned.at(-1), { timeout: 90_000 }).toMatchObject({
		to: phone, title: 'Your agent finished', body: 'e2e: push', data: { href: `/t/${t.id}`, kind: 'done' }, priority: 'normal', collapseId: `/t/${t.id}`
	});
	await expect.poll(rows).toEqual([phone]);

	// Busy, then not: tried again.
	push.tickets[phone] = 503;
	await t.update({ permissionMode: PermissionMode.ASK });
	const id = await t.asks('e2e-ask');
	await expect.poll(() => readFile(api.log, 'utf8')).toContain('503');
	delete push.tickets[phone];
	await expect.poll(() => push.phoned.at(-1), { timeout: 25_000 }).toMatchObject({ title: 'Your agent asks to use Bash', priority: 'high' });

	// Busy when the phone is signed out: not tried again, as it may be someone else's by then.
	const before = push.phoned.length;
	const busy = async () => (await readFile(api.log, 'utf8')).split('503').length;
	const seen = await busy();
	push.tickets[phone] = 503;
	await t.answer(id, PermissionDecision.ALLOW);
	await expect.poll(busy, { timeout: 30_000 }).toBeGreaterThan(seen);
	await alice.users.revokeAppSession({ id: here.id });
	const bob = as('bob', api);
	expect((await subscribe((await signInApp(bob, 'the same phone')).token, phone)).status).toBe(200);
	delete push.tickets[phone];
	await new Promise((r) => setTimeout(r, 5000)); // past the next retry
	expect(push.phoned.slice(before)).toEqual([]);

	expect(push.phoned.every((m) => m.to === phone)).toBe(true);
	expect(JSON.stringify(push.phoned)).not.toContain('private detail');
	const log = await readFile(api.log, 'utf8');
	for (const secret of [phone, dead, lost, here.token]) expect(log).not.toContain(secret);
	expect(log).toContain('host=exp.host');
	push.stop();
});

test('push: without EXPO_PUSH a phone is told so, and one subscribed before gets nothing', async ({ startApi, as }) => {
	const push = await new FakePush().start();
	const api = await startApi({ TEST_PUSH_URL: push.url, EXPO_PUSH: '1' });
	const alice = as('alice', api);
	const { token } = await signInApp(alice);
	const phone = push.phone();
	expect((await phoneCall(api, token, 'PushSubscribe', { endpoint: phone, kinds: ['done'] })).status).toBe(200);
	await api.restart({ EXPO_PUSH: '' });
	expect((await alice.users.me({})).expoPush).toBe(false);
	const off = 'push to the app is off on this Banda (EXPO_PUSH): alerts need the app open';
	for (const [method, body] of [['PushSubscribe', { endpoint: phone, kinds: ['done'] }], ['PushTest', { endpoint: phone }]] as const) {
		const r = await phoneCall(api, token, method, body);
		expect(r.status).not.toBe(200);
		expect(JSON.parse(r.text).message).toBe(off);
	}
	expect(push.phoned).toEqual([]);
	push.stop();
});

type Shown = { title: string; body: string; tag: string; renotify: boolean; data: unknown; close: () => void };
type Worker = { registration: ServiceWorkerRegistration; shown: Shown[]; NotificationEvent: new (type: string, init: object) => Event } & EventTarget;
/**
 * The page's service worker, keeping its notifications itself: Chromiums running side by side on one Mac, as the
 * suite's do, lose each other's from the system's list.
 */
async function recorded(page: Page) {
	await page.evaluate(async () => void (await navigator.serviceWorker.ready));
	const [worker] = page.context().serviceWorkers();
	await worker.evaluate(() => {
		const sw = self as unknown as Worker;
		sw.shown = [];
		const show = sw.registration.showNotification.bind(sw.registration);
		sw.registration.showNotification = async (title, o) => {
			await show(title, o); // the real one still has to take it
			sw.shown = sw.shown.filter((n) => n.tag !== o!.tag);
			const n = { body: '', renotify: false, ...o, title, close: () => (sw.shown = sw.shown.filter((s) => s !== n)) } as Shown;
			sw.shown.push(n);
		};
		sw.registration.getNotifications = async (o) => sw.shown.filter((n) => !o?.tag || n.tag === o.tag) as unknown as Notification[];
	});
	return { worker, shown: () => worker.evaluate(() => (self as unknown as Worker).shown.map(({ title, body, tag, renotify }) => ({ title, body, tag, renotify }))) };
}

test('push: a click goes to the alert in the open Banda, one the service worker doesn’t control yet too', async ({ as }) => {
	const page = await as('alice').page({ permissions: ['notifications'] });
	await page.goto('/settings');
	const { worker } = await recorded(page);
	expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
	// The click itself is the system's: the worker gets its event.
	await worker.evaluate(async () => {
		const sw = self as unknown as Worker;
		const show = Object.getPrototypeOf(sw.registration) as ServiceWorkerRegistration;
		await show.showNotification.call(sw.registration, 'Your agent has a question', { tag: '/search', data: { href: '/search' } });
		const [notification] = await show.getNotifications.call(sw.registration);
		sw.dispatchEvent(new sw.NotificationEvent('notificationclick', { notification }));
	});
	await expect(page).toHaveURL(/\/search$/);
	expect(page.context().pages()).toHaveLength(1);
});

test('push: a gone subscription is forgotten, a browser changes hands, an unknown push service is refused, a restart repeats nothing', async ({ startApi, as }) => {
	const { push, api } = await setup(startApi);
	const [alice, bob] = [as('alice', api), as('bob', api)];
	push.signedBy((await alice.users.me({})).pushKey, api.url);
	const rows = (endpoint: string) => sql(`select user_id from push_subscriptions where endpoint = '${endpoint}'`, api.db);

	await refused(alice.threads.pushSubscribe({ ...push.device().subscription(), endpoint: 'https://push.evil.example/x' }), "this browser's push service (push.evil.example) isn't one Banda knows");

	const [gone, shared, witness] = [push.device(), push.device(), push.device()];
	push.status[new URL(gone.endpoint).pathname] = 410;
	await alice.threads.pushSubscribe(gone.subscription());
	await alice.threads.pushSubscribe(witness.subscription());
	await alice.threads.pushSubscribe(shared.subscription());
	await bob.threads.pushSubscribe(shared.subscription()); // bob signs in on alice's browser
	expect(await rows(shared.endpoint)).toBe(bob.id);

	const t = await alice.create({ prompt: 'e2e: push' });
	await expect.poll(() => titles(push, witness), { timeout: 90_000 }).toEqual(['Your agent finished']);
	await expect.poll(() => rows(gone.endpoint)).toBe('');
	expect(push.to(shared)).toEqual([]);

	// Restarted, the API takes its first snapshot as what was: nothing again, and new alerts still come.
	await api.restart();
	await new Promise((r) => setTimeout(r, 3000));
	expect(titles(push, witness)).toEqual(['Your agent finished']);
	await t.send('e2e-hold:again');
	await t.holding('again');
	await new Promise((r) => setTimeout(r, 1000)); // a turn within the lists' delay (inboxDelay) goes unseen, and nobody left for it
	await t.release('again');
	// Sent before the runner is back, the thread may fail first: a restart's own (docs/deployment.md, "One replica").
	await expect.poll(() => titles(push, witness).slice(1).at(-1), { timeout: 90_000 }).toBe('Your agent finished');
	expect(push.to(gone)).toEqual([]);

	await bob.threads.pushUnsubscribe({ endpoint: shared.endpoint });
	expect(await rows(shared.endpoint)).toBe('');
	await alice.threads.pushUnsubscribe({ endpoint: witness.endpoint });
	expect(await rows(witness.endpoint)).toBe('');
	push.stop();
});

test('push: the VAPID key, like the identity keys, is in a Secret no pod mounts, and only its public half leaves the API', async ({ as }) => {
	expect(await exists('secret', 'banda-push')).toBe(true);
	const pods = await kube('get', 'pods', '-o', 'json');
	for (const secret of ['banda-push', 'banda-identity']) expect(pods).not.toContain(secret); // nor the workload identity keys
	const der = Buffer.from(await kube('get', 'secret', 'banda-push', '-o', 'jsonpath={.data.vapid\\.der}'), 'base64');
	const { d, x, y } = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }).export({ format: 'jwk' });
	const me = await fetch(`${API}/banda.v1.UserService/Me`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Banda-User': as('alice').id, ...contractHeader },
		body: '{}'
	}).then((r) => r.text());
	const b64 = (s?: string) => Buffer.from(s!, 'base64url').toString('base64');
	expect(JSON.parse(me).pushKey).toBe(Buffer.concat([Buffer.from([4]), Buffer.from(x!, 'base64url'), Buffer.from(y!, 'base64url')]).toString('base64'));
	expect(me).not.toContain(b64(d));
});

/** A page whose push service is the fake: PushManager hands out the device's subscription. */
async function browser(u: User, device: Device, permission: 'default' | 'granted') {
	const page = await u.page();
	const sub = device.subscription();
	await page.addInitScript(
		({ endpoint, p256dh, auth, permission }) => {
			Object.defineProperty(Notification, 'permission', { get: () => permission });
			Notification.requestPermission = async () => (permission = 'granted');
			const fake = {
				endpoint,
				options: {} as { applicationServerKey?: ArrayBuffer },
				getKey: (name: string) => new Uint8Array(name === 'auth' ? auth : p256dh).buffer,
				unsubscribe: async () => (localStorage.removeItem('fake-push'), true)
			};
			PushManager.prototype.subscribe = async function (o) {
				fake.options.applicationServerKey = new Uint8Array(o!.applicationServerKey as ArrayBuffer).buffer;
				localStorage.setItem('fake-push', JSON.stringify([...new Uint8Array(fake.options.applicationServerKey)]));
				return fake as unknown as PushSubscription;
			};
			PushManager.prototype.getSubscription = async () => {
				const key = localStorage.getItem('fake-push');
				if (!key) return null;
				fake.options.applicationServerKey = new Uint8Array(JSON.parse(key)).buffer;
				return fake as unknown as PushSubscription;
			};
		},
		{ endpoint: sub.endpoint, p256dh: [...sub.p256dh], auth: [...sub.auth], permission: permission as NotificationPermission }
	);
	return page;
}

test('push: a browser that allows notifications before the API’s key is here still starts without finishes', async ({ startApi, as }) => {
	const { push, api } = await setup(startApi);
	const alice = as('alice', api);
	const device = push.device();
	const page = await browser(alice, device, 'default');
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	await page.route('**/banda.v1.UserService/Me', async (route) => (await held, route.continue()));
	await page.goto('/settings#notifications');
	const section = page.getByRole('region', { name: 'Notifications' });
	await section.getByRole('button', { name: 'Enable' }).click();
	await expect(section.getByText('On in this browser.')).toBeVisible();
	release();
	await expect.poll(() => sql(`select kinds from push_subscriptions where endpoint = '${device.endpoint}'`, api.db)).toBe('{asks,mention,login}');
	await expect(section.getByRole('checkbox', { name: /My agent finishes/ })).not.toBeChecked();
	push.stop();
});

test('push: the browser subscribes with the API’s key once allowed, a test notification arrives, sign-out unsubscribes', async ({ startApi, as }) => {
	const { push, api } = await setup(startApi);
	const alice = as('alice', api);
	push.signedBy((await alice.users.me({})).pushKey, api.url);
	const device = push.device();
	const page = await browser(alice, device, 'default');
	await page.goto('/settings#notifications');
	const section = page.getByRole('region', { name: 'Notifications' });
	await section.getByRole('button', { name: 'Enable' }).click();
	await expect(section.getByText('Also while Banda is closed.')).toBeVisible();
	await expect(page.evaluate(() => fetch('/manifest.webmanifest').then((r) => r.json()))).resolves.toMatchObject({ display: 'standalone' });
	// A newly subscribed device doesn't get finishes.
	await expect.poll(() => sql(`select kinds from push_subscriptions where endpoint = '${device.endpoint}'`, api.db)).toBe('{asks,mention,login}');
	await expect(section.getByRole('checkbox', { name: /My agent finishes/ })).not.toBeChecked();
	await section.getByRole('checkbox', { name: /My agent finishes/ }).check();
	await expect.poll(() => sql(`select kinds from push_subscriptions where endpoint = '${device.endpoint}'`, api.db)).toBe('{asks,done,mention,login}');

	// One that had notifications before push existed keeps its finishes.
	const earlier = push.device();
	await (await browser(alice, earlier, 'granted')).goto('/');
	await expect.poll(() => sql(`select kinds from push_subscriptions where endpoint = '${earlier.endpoint}'`, api.db)).toBe('{asks,done,mention,login}');

	await section.getByRole('button', { name: 'Send a test notification' }).click();
	await expect(section.getByRole('status')).toHaveText('Sent: it shows in a moment.');
	expect(push.to(device).map((p) => p.message)).toEqual([{ title: 'Notifications work', body: 'Banda reaches this device while it is closed.', href: '/settings', kind: 'test' }]);

	// Dev auth has no session to end: its /auth/logout would load Banda again, signed in, which subscribes anew.
	await page.route('**/auth/logout', (r) => r.fulfill({ body: 'signed out' }));
	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('menuitem', { name: 'Sign out' }).click();
	await expect(page.getByText('signed out')).toBeVisible();
	await expect.poll(() => sql(`select count(*) from push_subscriptions where endpoint = '${device.endpoint}'`, api.db)).toBe('0');
	push.stop();
});

test('push: the service worker shows a push, for Banda’s own pages only', async ({ as }) => {
	const alice = as('alice');
	const page = await alice.page({ permissions: ['notifications'] });
	await page.goto('/settings');
	const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
	const { shown } = await recorded(page);
	const cdp = await page.context().newCDPSession(page);
	const registration = new Promise<string>((resolve) =>
		cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
			const r = registrations.find((r: { scopeURL: string }) => r.scopeURL === scope);
			if (r) resolve(r.registrationId);
		})
	);
	await cdp.send('ServiceWorker.enable');
	const id = await registration;
	await cdp.send('ServiceWorker.deliverPushMessage', {
		origin: new URL(scope).origin,
		registrationId: id,
		data: JSON.stringify({ title: 'Your agent has a question', body: 'Fix the login', href: '/search', kind: 'asks' })
	});
	const question = { title: 'Your agent has a question', body: 'Fix the login', tag: '/search' };
	await expect.poll(shown).toEqual([{ ...question, renotify: true }]);
	// The same alert again (the page showed it too) replaces it silently; the next one about the thread alerts anew.
	const push = (title: string) =>
		cdp.send('ServiceWorker.deliverPushMessage', {
			origin: new URL(scope).origin,
			registrationId: id,
			data: JSON.stringify({ title, body: 'Fix the login', href: '/search', kind: 'asks' })
		});
	await push(question.title);
	await expect.poll(shown).toEqual([{ ...question, renotify: false }]);
	await push('Your agent asks to use Bash');
	await expect.poll(shown).toEqual([{ ...question, title: 'Your agent asks to use Bash', renotify: true }]);
	// Pages elsewhere aren't Banda's to open.
	await cdp.send('ServiceWorker.deliverPushMessage', {
		origin: new URL(scope).origin,
		registrationId: id,
		data: JSON.stringify({ title: 'Elsewhere', body: '', href: 'https://evil.example/', kind: 'asks' })
	});
	await expect.poll(shown).toContainEqual({ title: 'Elsewhere', body: '', tag: '/', renotify: true });
});
