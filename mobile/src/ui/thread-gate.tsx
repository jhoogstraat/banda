import type { ComponentType, ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { useThread, type OpenThread } from '@/state/thread';
import { Empty, LoadState } from './empty';
import { Sheet } from './form';

/** A page of a thread, once the thread is loaded. */
export function ThreadGate({ open, children }: { open: OpenThread; children: (thread: Thread) => ReactNode }) {
	const thread = useStore(open.state, (s) => (s.loaded && !s.missing ? s.thread : undefined));
	if (thread) return children(thread);
	return (
		<ScrollView contentInsetAdjustmentBehavior="automatic">
			<NoThread open={open} />
		</ScrollView>
	);
}

/** In a thread's place: that it loads, why it doesn't (it tries again by itself), or that there is none. */
export function NoThread({ open }: { open: OpenThread }) {
	const { missing, loadError } = useStore(open.state, ({ missing, loadError }) => ({ missing, loadError }));
	if (missing) return <Empty icon="questionmark.folder" title="Thread not found" text="It doesn't exist, it was deleted, or the link is wrong." />;
	return <LoadState error={loadError} />;
}

export type SheetProps = { open: OpenThread; thread: Thread; owner: boolean };

/** A sheet over the thread of its route, once the thread is there. The list's copy will do; opening it leaves the thread unread. */
export const threadSheet = (Content: ComponentType<SheetProps>) =>
	function ThreadSheet() {
		const open = useThread(useLocalSearchParams<{ id: string }>().id, false);
		const { me } = usePeople();
		const { thread, loadError, missing } = useStore(open.state, ({ thread, loadError, missing }) => ({ thread, loadError, missing }));
		if (!thread) return <Sheet error={missing ? 'This thread doesn’t exist, or the link is wrong.' : loadError} />;
		return <Content open={open} thread={thread} owner={thread.ownerId === me?.id} />;
	};
