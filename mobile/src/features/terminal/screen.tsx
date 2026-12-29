import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { api } from '@/api/client';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { useThread } from '@/state/thread';
import { Empty } from '@/ui';
import { ThreadGate } from '@/ui/thread-gate';
import { Terminal } from './terminal';

/** A shell in the thread's environment, its owner's only. Opening it wakes a paused one. */
export function TerminalScreen() {
	const { id: threadId } = useLocalSearchParams<{ id: string }>();
	const open = useThread(threadId);
	const me = useStore(inbox, (s) => s.me?.id);
	const top = useHeaderHeight();
	return (
		<View style={[styles.page, { paddingTop: top }]}>
			<ThreadGate open={open}>
				{(thread) =>
					thread.ownerId === me ? (
						<Terminal
							open={(size, signal) => api.openTerminal({ threadId, ...size }, { signal })}
							write={(data) => api.writeTerminal({ threadId, data })}
							resize={(cols, rows) => api.resizeTerminal({ threadId, cols, rows })}
						/>
					) : (
						<Empty icon="terminal" title="Only the thread owner can open the terminal." />
					)
				}
			</ThreadGate>
		</View>
	);
}

const styles = StyleSheet.create({ page: { flex: 1 } });
