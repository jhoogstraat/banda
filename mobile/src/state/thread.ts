import { useCallback, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { Code, ConnectError } from '@connectrpc/connect';
import { useFocusEffect } from 'expo-router';
import Storage from 'expo-sqlite/kv-store';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { apply, itemAt, newChat, prepend, type Chat } from '@web/events.ts';
import { Mode, type PlanItem, type SlashCommand, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { repoFixable } from '@web/chat-text.ts';
import { retryText } from '@web/compose.ts';
import { rows, type Row } from './chat-view';
import { inbox } from './inbox';
import { createStore, type Store } from './store';
import { keepOpen, onScreen } from './stream';

// One open thread, as the web's thread page keeps it: the thread, its chat and the stream that feeds both. Its pages
// (chat, diff, files, …) share one through useThread; it closes a little after the last of them.

const TAIL = 500;
const PAGE = 500;

export type ThreadState = {
	thread?: Thread;
	/** The stream sent `thread`: it is no longer the list's copy. */
	loaded?: boolean;
	rows: Row[];
	streaming: string;
	plan: PlanItem[];
	commands: SlashCommand[];
	/** "Anthropic is overloaded · retrying 3/10", or ''. */
	retry: string;
	/** What a starting environment waits on. */
	waiting: string;
	present: string[];
	typing: Record<string, number>;
	/** The oldest loaded event's seq; history starts at 1. */
	oldest: bigint;
	loadingOlder: boolean;
	/** The replay is over: from here on, events are news. */
	live: boolean;
	/** `rows` shows the whole replay: the chat can open where it should. */
	ready: boolean;
	offline: boolean;
	/** There is no such thread. */
	missing: boolean;
	/** Why the thread couldn't be loaded; retried every second. */
	loadError: string;
	/** What the last action failed with, for the composer. */
	error: string;
	/** The latest status change's reason, e.g. why the environment failed. */
	reason: string;
	/** Bumped when the diff, sub-threads or the pull request changed, for what loads them. */
	diff: number;
	lineage: number;
	pull: number;
	/** The first row since I last looked. */
	newFrom?: number;
};

// The last event I saw of each thread. Of the latest 300 threads only, or it would grow for ever.
const seen = new Map<string, number>(JSON.parse(Storage.getItemSync('seen') ?? '[]'));
function saw(id: string, seq: number) {
	seen.delete(id);
	seen.set(id, seq);
	if (seen.size > 300) seen.delete(seen.keys().next().value!);
	Storage.setItemSync('seen', JSON.stringify([...seen]));
}

export class OpenThread {
	readonly id: string;
	readonly state: Store<ThreadState>;
	readonly chat: Chat = newChat();
	private ctrl = new AbortController();
	private watching = false;
	private users = 0;
	/** Its pages in front: what arrives is seen. */
	private looks = 0;
	/** The thread as the stream last sent it, without what a page shows ahead of its call. */
	private sent?: Thread;
	private linger?: ReturnType<typeof setTimeout>;
	private flushing?: ReturnType<typeof setTimeout>;
	private reading?: ReturnType<typeof setTimeout>;
	private seen: number;

	constructor(id: string) {
		this.id = id;
		this.seen = seen.get(id) ?? 0;
		const known = [...inbox.get().list, ...inbox.get().mentioned].find((t) => t.id === id);
		this.state = createStore<ThreadState>({
			thread: known, // the list's copy shows the header at once; the stream sends the rest
			rows: [], streaming: '', plan: [], commands: [], retry: '', waiting: '', present: [], typing: {},
			oldest: 0n, loadingOlder: false, live: false, ready: false, offline: false, missing: false, loadError: '', error: '', reason: '', diff: 0, lineage: 0, pull: 0
		});
	}

	/** Shows the chat as it is now. Coalesced: a burst of events, or of streamed words, is one render. */
	private flush = () => {
		if (this.flushing) return;
		this.flushing = setTimeout(() => {
			this.flushing = undefined;
			const c = this.chat;
			const s = this.state.get();
			let newFrom = s.newFrom;
			if (s.live && !newFrom && this.seen) {
				if (this.seen >= Number(s.oldest)) newFrom = c.items.find((i) => i.key > this.seen)?.key;
				this.seen = 0; // marked once, on opening
			}
			this.state.set({
				ready: s.live,
				newFrom,
				rows: rows(c, s.rows),
				streaming: c.streaming,
				plan: c.plan,
				commands: c.commands,
				retry: retryText(c.retry),
				waiting: c.waiting,
				present: c.present,
				typing: { ...c.typing }
			});
		}, this.state.get().live ? 50 : 150);
	};

	private watch() {
		this.watching = true;
		const { chat, state } = this;
		let seq = 0n;
		keepOpen(
			this.ctrl.signal,
			async (signal) => {
				chat.streaming = ''; // deltas aren't replayed: drop a half-finished text
				try {
					for await (const { event, thread } of api.watchThread({ threadId: this.id, afterSeq: seq, tail: TAIL }, { signal })) {
						state.set({ offline: false });
						if (thread) {
							this.sent = thread;
							state.set({ thread, loaded: true, loadError: '' });
						}
						if (!event) continue;
						apply(chat, event);
						this.flush();
						if (event.context) continue;
						if (event.seq) {
							if (!state.get().oldest) state.set({ oldest: event.seq });
							seq = event.seq;
							this.markRead();
						}
						const kind = event.kind;
						if (kind.case === 'presenceChanged') state.set({ live: true });
						if (kind.case === 'diffChanged' && state.get().live) state.set({ diff: state.get().diff + 1 }); // not by the replay: what loads it gets the current one
						if (kind.case === 'lineageUpdate') state.set({ lineage: state.get().lineage + 1 });
						if (kind.case === 'pullRequestChanged') state.set({ pull: state.get().pull + 1 });
						if (kind.case === 'statusChanged') state.set({ reason: kind.value.reason });
					}
				} catch (e) {
					const { code } = ConnectError.from(e);
					if (code === Code.NotFound || code === Code.PermissionDenied) {
						this.ctrl.abort(); // nothing to watch
						state.set({ missing: true, offline: false });
					} else if (!signal.aborted && !state.get().loaded) state.set({ loadError: errorText(e) });
					throw e;
				}
			},
			() => state.set({ offline: true })
		);
	}

	/** Marks the thread read while a page of it is in front, after a burst of events. */
	markRead = () => {
		clearTimeout(this.reading);
		this.reading = setTimeout(() => {
			if (!this.looks || !onScreen()) return;
			api.setView({ threadId: this.id, read: true }).catch(() => {});
			saw(this.id, Number(this.chat.seq));
		}, 500);
	};

	loadOlder = async (limit = PAGE) => {
		const { oldest, loadingOlder } = this.state.get();
		if (loadingOlder || oldest <= 1n) return;
		this.state.set({ loadingOlder: true });
		try {
			const { events } = await api.history({ threadId: this.id, beforeSeq: oldest, limit });
			prepend(this.chat, events);
			this.state.set({ oldest: events[0]?.seq ?? 1n, rows: rows(this.chat, this.state.get().rows) });
		} catch (e) {
			this.state.set({ error: errorText(e) });
		} finally {
			this.state.set({ loadingOlder: false });
		}
	};

	/** The key of the row that shows an event (from search), loading older history down to it. */
	find = async (seq: bigint): Promise<number | undefined> => {
		while (seq < this.state.get().oldest) {
			const before = this.state.get().oldest;
			await this.loadOlder(Math.min(1000, Number(before - seq) + 20));
			if (this.state.get().oldest === before) return undefined;
		}
		const i = itemAt(this.chat, seq);
		return i < 0 ? undefined : this.chat.items[i].key;
	};

	/** Runs a call and says what it failed with above the composer. True when it worked. */
	act = async (call: () => Promise<unknown>) => {
		try {
			await call();
			this.state.set({ error: '' });
			return true;
		} catch (e) {
			this.state.set({ error: errorText(e) });
			this.revert();
			return false;
		}
	};

	/** Shows a change right away; the stream confirms it, `revert` takes it back when its call failed. */
	assume = (change: Partial<Thread>) => {
		const { thread } = this.state.get();
		if (thread) this.state.set({ thread: { ...thread, ...change } });
	};
	revert = () => this.sent && this.state.set({ thread: this.sent });

	interrupt = () => this.act(() => api.interrupt({ threadId: this.id }));
	toggleMode = () => this.act(() => api.updateThread({ threadId: this.id, mode: this.state.get().thread?.mode === Mode.AGENT ? Mode.CHAT : Mode.AGENT }));

	/** A page shows it now: opening the stream waits for this, since React may throw away what it renders. */
	hold() {
		clearTimeout(this.linger);
		if (!this.watching) this.watch();
		this.users++;
	}
	release() {
		if (--this.users) return;
		// Going back to a thread just left finds it as it was.
		this.linger = setTimeout(() => this.close(), 30_000);
	}
	/** A page of it came to the front, until the returned function runs. */
	look = () => {
		this.looks++;
		this.markRead();
		const sub = AppState.addEventListener('change', (s) => s === 'active' && this.markRead());
		return () => {
			this.looks--;
			sub.remove();
		};
	};
	close() {
		this.ctrl.abort();
		for (const t of [this.linger, this.flushing, this.reading]) clearTimeout(t);
		if (open.get(this.id) === this) open.delete(this.id);
	}
}

const open = new Map<string, OpenThread>();

/** The thread `id` if a page has it open, for what runs outside of components (a menu's actions). */
export const openThread = (id: string) => open.get(id);

/** The open thread `id`, held while the calling component is on screen. A page that doesn't show what happened in it isn't a `look`: the thread stays unread. */
export function useThread(id: string, look = true): OpenThread {
	const thread = useMemo(() => {
		let t = open.get(id);
		if (!t) open.set(id, (t = new OpenThread(id)));
		return t;
	}, [id]);
	useEffect(() => {
		thread.hold();
		return () => thread.release();
	}, [thread]);
	useFocusEffect(useCallback(() => (look ? thread.look() : undefined), [thread, look]));
	return thread;
}

/** Closes every open thread (sign-out). */
export const closeThreads = () => [...open.values()].forEach((t) => t.close());

export const isOwner = (t?: Thread) => !!t && t.ownerId === inbox.get().me?.id;

export const itemsOf = (s: ThreadState) => s.rows.map((r) => r.item);
/** I may still change or remove the thread's repository: it was never checked out. */
export const fixable = (s: ThreadState) => repoFixable(s.thread, inbox.get().me?.id, itemsOf(s), s.reason);
