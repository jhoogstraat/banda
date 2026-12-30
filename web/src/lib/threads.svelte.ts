import { goto } from '$app/navigation';
import { page } from '$app/state';
import { api, userApi } from './api';
import { type Decision, type Thread, type User } from './gen/banda/v1/banda_pb.js';
import { alerts, families, merge, sectionOf, type Alert, type AlertKind, type Family } from './inbox';
import { boardGroup as groupAt, nameOf, projectName, projectOf, projectsOf, waitingFor } from './projects';
import { show } from './show';
import { keepOpen } from './stream';

// `search` and `project` (a repo URL, or noRepo) filter the sidebar's threads.
export const threads = $state({
	list: [] as Thread[],
	loaded: false, // the list came
	mentioned: [] as Thread[],
	// What I can decide now, oldest first.
	decisions: [] as Decision[],
	loginNeeded: false,
	users: [] as User[],
	me: undefined as User | undefined,
	// This Banda has a team Console identity threads can run on.
	teamIdentity: false,
	search: '',
	project: '',
	// Sidebar families the user unfolded, by parent id.
	expanded: {} as Record<string, boolean>,
	// Ticks every 30 s so ages and snooze ends stay current.
	now: Date.now(),
	// Browser notification permission; 'default' until the user answers.
	notify: typeof Notification === 'undefined' ? 'denied' : Notification.permission,
	// This browser's web push subscription, once the API has it; else why there is none.
	pushEndpoint: '',
	pushError: ''
});

// The API's VAPID key (Me): push subscriptions are made with it.
let pushKey: Uint8Array | undefined;

// Who I am; everything else comes from watchInbox.
export async function loadMe() {
	const { user, teamIdentity, pushKey: key } = await userApi.me({});
	Object.assign(threads, { me: user, teamIdentity });
	pushKey = key.length ? key : undefined;
	subscribePush();
}

// The thread on screen counts as read: the page marks it read as events arrive.
export const unread = (t: Thread) => t.unread && page.params.id !== t.id;

// What wants me, shown in the tab title: every thread in Needs input, a login needed, and unread Mentioned and Ready threads.
export const attention = () =>
	threads.list.filter((t) => sectionOf(t, threads.now) === 'needs').length +
	Number(threads.loginNeeded) +
	[...threads.mentioned, ...threads.list.filter((t) => sectionOf(t, threads.now) === 'ready')].filter(unread).length;

// "Waiting for you · Bash" while the thread waits on a person's answer (see waitingFor).
export const waiting = (t: Thread) => waitingFor(t, threads.me?.id, userName);

// Keeps the sidebar live. Reconnects keep the list, so what changed while offline still notifies.
export function watchInbox(signal: AbortSignal) {
	let list: Thread[] | undefined;
	let heard = Date.now();
	keepOpen(signal, async (signal) => {
		for await (const res of api.watchThreads({}, { signal })) {
			const asleep = Date.now() - heard > 60_000;
			heard = Date.now();
			if (res.users.length) threads.users = res.users;
			// A page that slept (a phone's, in the background) doesn't repeat on waking what was pushed meanwhile.
			const news = list && !(asleep && threads.pushEndpoint) ? alerts(list, threads.loginNeeded, res, userName) : [];
			const next = merge(list ?? [], res);
			if (next !== list) Object.assign(threads, { loaded: true, list: next.filter((t) => !t.mentioned), mentioned: next.filter((t) => t.mentioned) });
			list = next;
			if (res.decisions) threads.decisions = res.decisions.decisions;
			threads.loginNeeded = res.loginNeeded ?? threads.loginNeeded;
			news.forEach(notify);
		}
	});
}

// Shows an alert unless it is for the page on screen. With a push subscription the API sends it as well, and show()
// makes one of the two. Never throws: Chrome on Android has no `new Notification`.
async function notify({ href, title, body, kind }: Alert) {
	if (threads.notify !== 'granted' || !notifyKinds[kind] || (!document.hidden && page.url.pathname === href)) return;
	try {
		// The service worker handles the click.
		const reg = await navigator.serviceWorker?.getRegistration();
		if (reg) return await show(reg, { title, body, href });
		const n = new Notification(title, { body, tag: href });
		n.onclick = () => {
			window.focus();
			goto(href);
			n.close();
		};
	} catch (e) {
		console.warn('notification not shown', e);
	}
}

let justAllowed = false;
export async function askNotify() {
	const before = threads.notify;
	threads.notify = await Notification.requestPermission();
	justAllowed = before !== 'granted' && threads.notify === 'granted';
	await subscribePush();
}

// Subscribes this browser to web push and tells the API (again on each load, with this browser's kinds), so alerts
// reach it while Banda isn't open. A browser without a push service (Brave by default) still notifies while open.
export async function subscribePush() {
	if (threads.notify !== 'granted' || !pushKey || !('PushManager' in window)) return;
	try {
		const reg = await navigator.serviceWorker.ready;
		let sub = await reg.pushManager.getSubscription();
		const key = sub?.options.applicationServerKey;
		if (sub && (!key || !equal(new Uint8Array(key), pushKey))) {
			await sub.unsubscribe(); // made with an earlier key: the API can't push to it
			sub = null;
		}
		sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey as Uint8Array<ArrayBuffer> });
		// A browser that just allowed notifications isn't pushed every finished turn: news, not a demand. One that push
		// doesn't reach shows them, as it only notifies while Banda is open; one that had them before push existed, too.
		if (justAllowed && !localStorage.getItem(kindsKey)) {
			notifyKinds.done = false;
			localStorage.setItem(kindsKey, JSON.stringify(notifyKinds));
		}
		await api.pushSubscribe({
			endpoint: sub.endpoint,
			p256dh: new Uint8Array(sub.getKey('p256dh')!),
			auth: new Uint8Array(sub.getKey('auth')!),
			kinds: Object.entries(notifyKinds).flatMap(([k, on]) => (on ? [k] : []))
		});
		Object.assign(threads, { pushEndpoint: sub.endpoint, pushError: '' });
	} catch (e) {
		Object.assign(threads, { pushEndpoint: '', pushError: e instanceof Error ? e.message : String(e) });
	}
}

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

// Ends the session, unsubscribing this browser first: its alerts are the next user's otherwise.
export async function signOut() {
	try {
		const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription();
		if (sub) await Promise.allSettled([api.pushUnsubscribe({ endpoint: sub.endpoint }), sub.unsubscribe()]);
	} finally {
		location.href = '/auth/logout';
	}
}

// Whether someone uses this tab: it is visible and had input in the last minute. The API hears of it (ReportActive,
// at most every 15 s) and holds alerts for the page they are on.
let lastInput = 0;
let reported = 0;
const tab = crypto.randomUUID?.() ?? String(Math.random());
const inUse = () => !document.hidden && Date.now() - lastInput < 60_000;
const report = (path: string) => api.reportActive({ tab, path }).catch(() => {});
export function reportActivity(signal: AbortSignal) {
	const used = () => {
		lastInput = Date.now();
		if (lastInput - reported > 15_000) {
			reported = lastInput;
			report(page.url.pathname);
		}
	};
	for (const e of ['pointerdown', 'keydown', 'wheel', 'touchmove']) addEventListener(e, used, { capture: true, passive: true, signal });
	document.addEventListener('visibilitychange', () => (document.hidden ? ((reported = 0), report('')) : used()), { signal });
	// A click on a notification the service worker showed: its page.
	navigator.serviceWorker?.addEventListener('message', (e) => e.data?.href && goto(e.data.href), { signal });
}
// After a navigation the page in use is another.
export const reportPage = () => inUse() && ((reported = Date.now()), report(page.url.pathname));

// Which kinds of notification this browser shows (Settings), all by default; a newly subscribed one skips finishes
// (subscribePush). Its push subscription carries them, as the service worker can't read them here.
const kindsKey = 'banda.notify';
export const notifyKinds: Record<AlertKind, boolean> = $state({
	asks: true,
	done: true,
	mention: true,
	login: true,
	...JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(kindsKey)) || '{}')
});
export function setNotifyKind(kind: AlertKind, on: boolean) {
	notifyKinds[kind] = on;
	localStorage.setItem(kindsKey, JSON.stringify(notifyKinds));
	subscribePush();
}

export const userName = (id: string) => nameOf(threads.users, id);

// The projects of all loaded threads, most recently active first.
export const projects = () => projectsOf([...threads.list, ...threads.mentioned]);

export function matches(t: Thread) {
	const q = threads.search.trim().toLowerCase();
	return (
		(!threads.project || projectOf(t) === threads.project) &&
		(!q || `${t.title} ${projectName(t.repoUrl)}`.toLowerCase().includes(q))
	);
}

export const sidebarSections = () => families(threads.list.filter(matches), threads.now);

const contains = (f: Family, id?: string): boolean => f.children.some((c) => c.thread.id === id || contains(c, id));

// Unfolded by the user, or by default while one of its sub-threads (or a race's tries) is on screen.
export const unfolded = (f: Family) => threads.expanded[f.race ?? f.thread.id] ?? contains(f, page.params.id);

// A family's threads as the sidebar shows them: a folded race by its row's try.
export const visible = (f: Family): Thread[] =>
	f.race && unfolded(f) ? f.children.flatMap(visible) : [f.thread, ...(unfolded(f) ? f.children.flatMap(visible) : [])];

// The sidebar's threads top to bottom, for j/k.
export const sidebarOrder = () => [threads.mentioned.filter(matches), ...Object.values(sidebarSections()).flat().map(visible)].flat();

// The team board, live while the component calling this is mounted: everyone's recent, unsettled threads with
// who is in them; no list until it came, `offline` while reconnecting.
export function teamBoard() {
	const board = $state<{ list?: Thread[]; offline: boolean }>({ offline: false });
	$effect(() => {
		const ctrl = new AbortController();
		let list: Thread[] = [];
		const watch = async (signal: AbortSignal) => {
			for await (const res of api.watchThreads({ team: true }, { signal })) Object.assign(board, { list: (list = merge(list, res)), offline: false });
		};
		keepOpen(ctrl.signal, watch, () => (board.offline = true));
		return () => ctrl.abort();
	});
	return board;
}

export const boardGroup = (t: Thread) => groupAt(t, threads.now);
