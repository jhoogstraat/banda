import { goto } from '$app/navigation';
import { page } from '$app/state';
import { api, userApi } from './api';
import { type Decision, type Thread, type User } from './gen/banda/v1/banda_pb.js';
import { alerts, families, sectionOf, type Alert, type AlertKind, type Family, type Inbox } from './inbox';
import { boardGroup as groupAt, projectOf, projectName, waitingFor } from './projects';
import { show } from './show';
import { keepOpen } from './stream';

export { branchOf, lastActive, noRepo, projectName, projectOf, type BoardGroups } from './projects';

// `search` and `project` (a repo URL, or noRepo) filter the sidebar's threads.
export const threads = $state({
	list: [] as Thread[],
	mentioned: [] as Thread[],
	// What I can decide now (InboxWatch), oldest first.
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

// Who is here; the threads come from watchInbox.
export async function loadPeople() {
	const [{ users }, { user, teamIdentity, pushKey: key }] = await Promise.all([userApi.listUsers({}), userApi.me({})]);
	Object.assign(threads, { users, me: user, teamIdentity });
	pushKey = key.length ? key : undefined;
	subscribePush();
}

// Someone who signed in for the first time since the people were loaded: their threads and posts need a name.
const met = new Set<string>();
export function meet(ids: string[]) {
	const strangers = ids.filter((id) => !/^(agent|system)/.test(id) && !met.has(id) && !threads.users.some((u) => u.id === id));
	if (!strangers.length || !threads.users.length) return;
	strangers.forEach((id) => met.add(id)); // asked for once: who left Banda has no name to find
	loadPeople().catch(() => strangers.forEach((id) => met.delete(id)));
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

// Keeps the sidebar live: InboxWatch sends it whenever it changes. Reconnects
// keep the last snapshot, so what changed while offline still notifies.
export function watchInbox(signal: AbortSignal) {
	let prev: Inbox | undefined;
	let heard = Date.now();
	keepOpen(signal, async (signal) => {
		for await (const res of api.inboxWatch({}, { signal })) {
			const asleep = Date.now() - heard > 60_000;
			heard = Date.now();
			if (res.loginNeeded === undefined) continue; // a keepalive
			const was = prev;
			prev = res;
			Object.assign(threads, { list: res.threads, mentioned: res.mentioned, decisions: res.decisions, loginNeeded: res.loginNeeded });
			meet(res.mentioned.map((t) => t.ownerId));
			// A page that slept (a phone's, in the background) doesn't repeat on waking what was pushed meanwhile.
			if (was && !(asleep && threads.pushEndpoint)) alerts(was, res, userName).forEach(notify);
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

export async function askNotify() {
	const before = threads.notify;
	threads.notify = await Notification.requestPermission();
	// A browser that just allowed notifications doesn't buzz for every finished turn: news, not a demand. Decided here, as
	// subscribing may wait for the API's key. One that had them before push existed keeps what it had.
	if (before !== 'granted' && threads.notify === 'granted' && !localStorage.getItem(kindsKey)) {
		notifyKinds.done = false;
		localStorage.setItem(kindsKey, JSON.stringify(notifyKinds));
	}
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

// Actors are user ids, or "agent:<threadId>" for other agents posting through MCP.
export function userName(id: string) {
	return id.startsWith('agent:')
		? `Agent · ${id.slice(6, 12)}`
		: (threads.users.find((u) => u.id === id)?.name ?? id);
}

// The projects of all loaded threads, most recently active first.
export const projects = () => [...new Set([...threads.list, ...threads.mentioned].map(projectOf))];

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

// Keeps a team board live: `on` gets each TeamWatch snapshot (everyone's recent, unsettled threads with who is in
// them), and undefined while reconnecting.
export const watchTeam = (signal: AbortSignal, on: (threads?: Thread[]) => void) =>
	keepOpen(
		signal,
		async (signal) => {
			for await (const res of api.teamWatch({}, { signal })) {
				if (!res.board) continue; // a keepalive
				meet(res.board.threads.map((t) => t.ownerId));
				on(res.board.threads);
			}
		},
		() => on(undefined)
	);

export const boardGroup = (t: Thread) => groupAt(t, threads.now);
