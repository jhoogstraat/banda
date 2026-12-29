import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { Empty, LoadState } from './empty';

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
