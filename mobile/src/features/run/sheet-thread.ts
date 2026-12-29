import { useLocalSearchParams } from 'expo-router';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { useThread } from '@/state/thread';

/** A sheet's thread, from its route. */
export function useSheetThread() {
	const { id } = useLocalSearchParams<{ id: string }>();
	const open = useThread(id, false);
	const { me } = usePeople();
	const { thread, loadError, missing } = useStore(open.state, (s) => ({ thread: s.thread, loadError: s.loadError, missing: s.missing }));
	return { id, open, thread, me, owner: !!me && thread?.ownerId === me.id, loadError: missing ? 'This thread doesn’t exist, or the link is wrong.' : loadError };
}
