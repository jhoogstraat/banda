import { timestampMs } from '@bufbuild/protobuf/wkt';
import { Status, type Thread, type WatchThreadsResponse } from './gen/banda/v1/banda_pb.js';

/** `list` with what WatchThreads sent since, latest first. The same list when that was nothing. */
export function merge(list: Thread[], { all, threads, gone }: Pick<WatchThreadsResponse, 'all' | 'threads' | 'gone'>): Thread[] {
	if (!all && !threads.length && !gone.length) return list;
	const old = new Set([...gone, ...threads.map((t) => t.id)]);
	const at = (t: Thread) => (t.updatedAt ? timestampMs(t.updatedAt) : 0);
	return [...threads, ...(all ? [] : list.filter((t) => !old.has(t.id)))].sort((a, b) => at(b) - at(a));
}

// A finished thread stays in Ready this long, or while it is unread; then it sinks to Earlier.
export const readyFor = 3 * 24 * 3600_000;

// What the thread waits on from people: its permission requests ("plan" for a plan) and teammates' turn requests.
export const asks = (t: Thread) => [
	...t.permissionTools.map((n) => ({ ExitPlanMode: 'plan', AskUserQuestion: 'a question' })[n] ?? n),
	...Array<string>(t.turnRequests).fill('turn request')
];
// "Bash", "plan", "2 requests".
export const asking = (list: string[]) => (list.length === 1 ? list[0] : `${list.length} requests`);

// The sidebar section of one of my threads. Precedence: settled > snoozed > what blocks on me (a permission or
// plan request, a teammate's turn request, an error) > running > finished: Ready, or Earlier once it is old and read.
export const sectionOf = (t: Thread, now = Date.now()) =>
	t.settled
		? 'settled'
		: t.snoozedUntil && timestampMs(t.snoozedUntil) > now
			? 'snoozed'
			: t.permissionPending || t.turnRequests || t.status === Status.ERRORED
				? 'needs'
				: t.status === Status.STARTING || t.status === Status.WORKING
					? 'working'
					: t.unread || !t.updatedAt || now - timestampMs(t.updatedAt) < readyFor
						? 'ready'
						: 'earlier';

// A sidebar thread with its sub-threads nested under it. A race's tries are one family: `race` is its id,
// `children` the tries, `thread` the most urgent one.
export type Family = { thread: Thread; children: Family[]; race?: string };

export const size = (f: Family): number => (f.race ? 0 : 1) + f.children.reduce((n, c) => n + size(c), 0);

export const urgency = ['needs', 'ready', 'working', 'earlier', 'snoozed', 'settled'];

// My threads as families, by section. A family sits in the most urgent section of any member, so a
// sub-thread that needs me surfaces with its parent. A thread whose parent isn't listed is a root.
export function families(list: Thread[], now = Date.now()) {
	const byId = new Map(list.map((t) => [t.id, { thread: t, children: [] } as Family]));
	let roots: Family[] = [];
	for (const f of byId.values()) {
		const parent = byId.get(f.thread.parentId);
		if (parent && parent !== f) parent.children.push(f);
		else roots.push(f);
	}
	const rank = (f: Family): number => Math.min(urgency.indexOf(sectionOf(f.thread, now)), ...f.children.map(rank));
	// The tries of a race (2 or more listed) become one family where the first of them was.
	const tries = new Map<string, Family[]>();
	for (const f of roots) tries.set(f.thread.raceId, [...(tries.get(f.thread.raceId) ?? []), f]);
	roots = roots.flatMap((f) => {
		const all = tries.get(f.thread.raceId)!;
		if (!f.thread.raceId || all.length < 2) return [f];
		if (all[0] !== f) return [];
		const lead = all.reduce((a, b) => (rank(b) < rank(a) ? b : a));
		return [{ thread: lead.thread, children: all, race: f.thread.raceId }];
	});
	const out: Record<string, Family[]> = Object.fromEntries(urgency.map((s) => [s, []]));
	for (const f of roots) out[urgency[rank(f)]].push(f);
	return out;
}

// "Fix the login (2/3)" -> "Fix the login".
export const raceTitle = (t: Thread) => t.title.replace(/ \(\d+\/\d+\)$/, '');

// Which setting (Settings, Notifications) an alert falls under: my agent asks or fails (both block me), it finishes, a mention (or
// handoff), a login needed.
export type AlertKind = 'asks' | 'done' | 'mention' | 'login';
export const alertKinds: [AlertKind, string, string][] = [
	['asks', 'My agent asks or fails', 'A permission, a plan, a question, a teammate asks to run it, or the thread failed'],
	['done', 'My agent finishes', ''],
	['mention', 'Mentions', 'Also a thread handed to me'],
	['login', 'Login needed', 'Claude Code needs me to log in again']
];
export type Alert = { href: string; title: string; body: string; kind: AlertKind };

// What deserves a notification when `next` (WatchThreads) follows the list `prev`: for my threads unless snoozed or
// settled a new teammate turn request, the agent asking for permission or a plan approval, a turn finished, a failure;
// also a new mention and a login needed. internal/api/alerts.go is its copy for push: both run alerts.cases.json.
export function alerts(prev: Thread[], login: boolean, next: Pick<WatchThreadsResponse, 'threads' | 'loginNeeded'>, name: (id: string) => string = (id) => id): Alert[] {
	const was = new Map(prev.map((t) => [t.id, t]));
	const out: Alert[] = [];
	const push = (t: Thread, title: string, kind: AlertKind) => out.push({ href: `/t/${t.id}`, title, body: t.title, kind });
	for (const t of next.threads) {
		const p = was.get(t.id);
		if (t.mentioned) {
			if (!p?.mentioned) push(t, t.handoffTo ? `${name(t.ownerId)} hands you a thread` : `You were mentioned in ${name(t.ownerId)}'s thread`, 'mention');
			continue;
		}
		if (['snoozed', 'settled'].includes(sectionOf(t))) continue;
		if (t.turnRequests > (p?.turnRequests ?? 0)) push(t, 'A teammate asks to run your agent', 'asks');
		const fresh = t.permissionTools.filter((_, i) => !p?.permissionIds.includes(t.permissionIds[i]));
		if (fresh.includes('ExitPlanMode')) push(t, 'Your agent has a plan for you to approve', 'asks');
		else if (fresh.includes('AskUserQuestion')) push(t, 'Your agent has a question', 'asks');
		else if (fresh.length) push(t, `Your agent asks to use ${fresh[0]}`, 'asks');
		if (p?.status === t.status) continue;
		if (t.status === Status.AWAITING_INPUT && !t.turnRequests) push(t, 'Your agent finished', 'done');
		if (t.status === Status.ERRORED) push(t, 'Your thread failed', 'asks');
	}
	if (next.loginNeeded && !login)
		out.push({ href: '/settings', title: 'Log in to Claude', body: 'Your agents can’t run until you log in again.', kind: 'login' });
	return out;
}
