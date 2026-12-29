import { useLocalSearchParams } from 'expo-router';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { useThread } from '@/state/thread';
import { Below, Empty } from '@/ui';
import { ThreadGate } from '@/ui/thread-gate';
import { Terminal } from './terminal';

/** A shell in the thread's environment, its owner's only. Opening it wakes a paused one. */
export function TerminalScreen() {
	const { id: threadId } = useLocalSearchParams<{ id: string }>();
	const open = useThread(threadId);
	const me = useStore(inbox, (s) => s.me?.id);
	return (
		<Below>
			<ThreadGate open={open}>
				{(thread) =>
					thread.ownerId === me ? (
						<Terminal kind={{ case: 'threadId', value: threadId }} />
					) : (
						<Empty icon="terminal" title="Only the thread owner can open the terminal." />
					)
				}
			</ThreadGate>
		</Below>
	);
}

