import { api, errorText, userApi } from '@/api/client';
import { sameSession } from '@/api/session';
import { createStore, useStore } from './store';
import { keepOpen } from './stream';
import { alerts, families, sectionOf, type Alert, type Inbox } from '@web/inbox.ts';
import type { Decision, Thread, User } from '@web/gen/banda/v1/banda_pb.js';
import { projectOf, waitingFor } from '@web/projects.ts';

// What the web's sidebar knows (threads.svelte.ts), kept live by one InboxWatch stream while signed in.
export const inbox = createStore({
	list: [] as Thread[],
	mentioned: [] as Thread[],
	/** What I can decide now, oldest first. */
	decisions: [] as Decision[],
	loginNeeded: false,
	users: [] as User[],
	me: undefined as User | undefined,
	/** This Banda has a team Console identity threads can run on. */
	teamIdentity: false,
	/** This Banda pushes to phones through Expo. */
	expoPush: false,
	/** The first snapshot arrived. */
	ready: false,
	/** The stream is down: what is shown may be old. */
	offline: false,
	/** Why the first load failed. */
	error: '',
	/** Ticks every 30 s so ages and snooze ends stay current. */
	now: Date.now()
});

const listeners = new Set<(a: Alert) => void>();
/** Hears what changed between two snapshots and deserves a notification (`alerts` in inbox.ts). */
export const onAlert = (on: (a: Alert) => void) => {
	listeners.add(on);
	return () => void listeners.delete(on);
};

export async function loadPeople() {
	const mine = sameSession();
	const [{ users }, { user, teamIdentity, expoPush }] = await Promise.all([userApi.listUsers({}), userApi.me({})]);
	if (mine()) inbox.set({ users, me: user, teamIdentity, expoPush });
}

/** Runs until `signal` aborts (sign-out). Reconnects keep the last snapshot, so what changed meanwhile still alerts. */
export function watchInbox(signal: AbortSignal) {
	const tick = setInterval(() => inbox.set({ now: Date.now() }), 30_000);
	signal.addEventListener('abort', () => clearInterval(tick));
	let prev: Inbox | undefined;
	let heard = Date.now();
	return keepOpen(
		signal,
		async (signal) => {
			try {
				if (!inbox.get().me) await loadPeople();
			} catch (e) {
				inbox.set({ error: errorText(e) });
				throw e;
			}
			for await (const res of api.inboxWatch({}, { signal })) {
				// Coming back after a while the lists show what happened: no burst of banners for it.
				const asleep = Date.now() - heard > 60_000;
				heard = Date.now();
				if (res.keepalive) {
					inbox.set({ offline: false });
					continue;
				}
				const was = prev;
				prev = res;
				inbox.set({ list: res.threads, mentioned: res.mentioned, decisions: res.decisions, loginNeeded: res.loginNeeded, ready: true, offline: false, error: '', now: Date.now() });
				if (was && !asleep) for (const a of alerts(was, res, userName)) for (const on of listeners) on(a);
				// Someone signed in for the first time since: their threads and posts need a name.
				if ([...res.threads, ...res.mentioned].some((t) => !inbox.get().users.some((u) => u.id === t.ownerId))) loadPeople().catch(() => {});
			}
		},
		() => inbox.set({ offline: true })
	);
}

/** Empties everything, for the next person to sign in. */
export const clearInbox = () =>
	inbox.set({ list: [], mentioned: [], decisions: [], loginNeeded: false, users: [], me: undefined, teamIdentity: false, expoPush: false, ready: false, offline: false, error: '' });

/** Actors are user ids, or "agent:<threadId>" for other agents posting through MCP. */
export const nameIn = (users: User[], id: string) => (id.startsWith('agent:') ? `Agent · ${id.slice(6, 12)}` : (users.find((u) => u.id === id)?.name ?? id));
export const userName = (id: string) => nameIn(inbox.get().users, id);

/** For components: names and "me" that follow the store. */
export function usePeople() {
	const { users, me } = useStore(inbox, (s) => ({ users: s.users, me: s.me }));
	return { users, me, name: (id: string) => nameIn(users, id) };
}

/** "Waiting for you · Bash" while the thread waits on a person's answer, else ''. */
export function useWaiting(t: Thread | undefined) {
	const { me, name } = usePeople();
	return t ? waitingFor(t, me?.id, name) : '';
}

/** Shows a change to a thread in the lists at once; the stream's next snapshot has the truth. */
export function assume(id: string, change: Partial<Thread>) {
	const patch = (list: Thread[]) => list.map((t) => (t.id === id ? { ...t, ...change } : t));
	const { list, mentioned } = inbox.get();
	inbox.set({ list: patch(list), mentioned: patch(mentioned) });
}

/** The projects of my threads and those I'm mentioned in, most recently active first. */
export const projects = () => [...new Set([...inbox.get().list, ...inbox.get().mentioned].map(projectOf))];

export type Filter = { project: string; text: string };
export const matches = (t: Thread, { project, text }: Filter) =>
	(!project || projectOf(t) === project) && (!text.trim() || `${t.title} ${t.repoUrl}`.toLowerCase().includes(text.trim().toLowerCase()));

export const sections = (list: Thread[], filter: Filter, now: number) => families(list.filter((t) => matches(t, filter)), now);
export { sectionOf };
