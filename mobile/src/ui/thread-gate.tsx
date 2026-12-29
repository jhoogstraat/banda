import type { ComponentType, ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { useThread, type OpenThread } from '@/state/thread';
import { Empty, LoadState } from './empty';
import { Sheet } from './form';

/** A page of a thread once the thread is loaded; until then that it loads, why it doesn't, or that there is none. */
export function ThreadGate({ open, children }: { open: OpenThread; children: (thread: Thread) => ReactNode }) {
	const { thread, loaded, missing, loadError } = useStore(open.state, ({ thread, loaded, missing, loadError }) => ({ thread, loaded, missing, loadError }));
	if (thread && loaded && !missing) return children(thread);
	return (
		<ScrollView contentInsetAdjustmentBehavior="automatic">
			{missing ? <Empty icon="questionmark.folder" title="Thread not found" text="It doesn't exist, it was deleted, or the link is wrong." /> : <LoadState error={loadError} retry={open.load} />}
		</ScrollView>
	);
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
