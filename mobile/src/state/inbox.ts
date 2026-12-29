import { api, userApi } from '@/api/client';
import { errorText } from '@/api/error';
import { sameSession } from '@/api/session';
import { createStore, useStore } from './store';
import { keepOpen } from './stream';
import { alerts, merge, type Alert } from '@web/inbox.ts';
import type { Decision, Thread, User } from '@web/gen/banda/v1/banda_pb.js';
import { nameOf, projectsOf, waitingFor } from '@web/projects.ts';

// What the web's sidebar knows (threads.svelte.ts), kept live by one WatchThreads stream while signed in.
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
	/** The first list arrived. */
	ready: false,
	/** The stream is down: what is shown may be old. */
	offline: false,
	/** Why the first load failed. */
	error: '',
	/** Ticks every 30 s so ages and snooze ends stay current. */
	now: Date.now()
});

const listeners = new Set<(a: Alert) => void>();
/** Hears what changed and deserves a notification (`alerts` in inbox.ts). */
export const onAlert = (on: (a: Alert) => void) => {
	listeners.add(on);
	return () => void listeners.delete(on);
};

async function loadMe() {
	const mine = sameSession();
	const { user, teamIdentity, expoPush } = await userApi.me({});
	if (mine()) inbox.set({ me: user, teamIdentity, expoPush });
}

/** Runs until `signal` aborts (sign-out). Reconnects keep the list, so what changed meanwhile still alerts. */
export function watchInbox(signal: AbortSignal) {
	const tick = setInterval(() => inbox.set({ now: Date.now() }), 30_000);
	signal.addEventListener('abort', () => clearInterval(tick));
	let list: Thread[] | undefined;
	let heard = Date.now();
	return keepOpen(
		signal,
		async (signal) => {
			try {
				if (!inbox.get().me) await loadMe();
			} catch (e) {
				inbox.set({ error: errorText(e) });
				throw e;
			}
			for await (const res of api.watchThreads({}, { signal })) {
				// Coming back after a while the lists show what happened: no burst of banners for it.
				const asleep = Date.now() - heard > 60_000;
				heard = Date.now();
				if (res.users.length) inbox.set({ users: res.users });
				const { decisions, loginNeeded } = inbox.get();
				const news = list && !asleep ? alerts(list, loginNeeded, res, userName) : [];
				const next = merge(list ?? [], res);
				if (next !== list) inbox.set({ list: next.filter((t) => !t.mentioned), mentioned: next.filter((t) => t.mentioned), now: Date.now() });
				list = next;
				inbox.set({
					decisions: res.decisions?.decisions ?? decisions,
					loginNeeded: res.loginNeeded ?? loginNeeded,
					ready: true,
					offline: false,
					error: ''
				});
				for (const a of news) for (const on of listeners) on(a);
			}
		},
		() => inbox.set({ offline: true })
	);
}

/** Empties everything, for the next person to sign in. */
export const clearInbox = () =>
	inbox.set({ list: [], mentioned: [], decisions: [], loginNeeded: false, users: [], me: undefined, teamIdentity: false, expoPush: false, ready: false, offline: false, error: '' });

export const userName = (id: string) => nameOf(inbox.get().users, id);

/** For components: names and "me" that follow the store. */
export function usePeople() {
	const { users, me } = useStore(inbox, (s) => ({ users: s.users, me: s.me }));
	return { users, me, name: (id: string) => nameOf(users, id) };
}

/** "Waiting for you · Bash" while the thread waits on a person's answer, else ''. */
export function useWaiting(t: Thread | undefined) {
	const { me, name } = usePeople();
	return t ? waitingFor(t, me?.id, name) : '';
}

/** Shows a change to a thread in the lists at once; the stream has the truth. */
export function assume(id: string, change: Partial<Thread>) {
	const patch = (list: Thread[]) => list.map((t) => (t.id === id ? { ...t, ...change } : t));
	const { list, mentioned } = inbox.get();
	inbox.set({ list: patch(list), mentioned: patch(mentioned) });
}

/** The projects of my threads and those I'm mentioned in, most recently active first. */
export const projects = ({ list, mentioned } = inbox.get()) => projectsOf([...list, ...mentioned]);
