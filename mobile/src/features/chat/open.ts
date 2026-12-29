import { createContext, use } from 'react';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { emptyFeed, feedOf, type Feed } from './feed-rows';

/** The thread whose page this is, for everything in its chat. */
export const Open = createContext<OpenThread | undefined>(undefined);

export function useOpen() {
	const open = use(Open);
	if (!open) throw new Error('This belongs inside a thread’s page');
	return open;
}

/** Whether the thread is mine. */
export function useOwner() {
	const open = useOpen();
	const me = useStore(inbox, (s) => s.me?.id);
	return useStore(open.state, (s) => !!me && s.thread?.ownerId === me);
}

/** Whether the agent is at it. A step without a result when it isn't was cut off: its environment ended. */
export function useWorking() {
	return useStore(useOpen().state, (s) => s.thread?.status === Status.WORKING);
}

const opened = new Set<string>();

/** Whether a part of the chat is folded open, kept while its row is scrolled away: the list drops far rows. */
export const wasOpened = (id: string) => opened.has(id);
export const setOpened = (id: string, open: boolean) => void (open ? opened.add(id) : opened.delete(id));

const feeds = new WeakMap<OpenThread, Feed>();

/** The rows of the chat, with the text the agent is writing as the last one. */
export function useFeed(open: OpenThread) {
	return useStore(open.state, ({ rows, streaming }) => {
		const feed = feedOf(feeds.get(open) ?? emptyFeed, rows, streaming);
		feeds.set(open, feed);
		return feed;
	});
}
