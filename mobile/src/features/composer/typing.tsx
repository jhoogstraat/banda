import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { Glass, space, Text } from '@/ui';
import { typingText } from '@web/compose.ts';
import { typingNow } from '@web/events.ts';

/** "carol is typing…", for as long as they do. */
export function Typing({ open }: { open: OpenThread }) {
	const { me, name } = usePeople();
	const typing = useStore(open.state, (s) => s.typing);
	const [now, setNow] = useState(Date.now);
	const who = typingNow({ typing }, now).filter((id) => id !== me?.id);
	const some = who.length > 0;
	useEffect(() => {
		if (!some) return;
		const tick = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(tick);
	}, [some]);
	if (!some) return null;
	return (
		<Glass style={styles.pill}>
			<Text kind="foot" tone="muted" numberOfLines={1} accessibilityLiveRegion="polite">
				{typingText(who.map(name))}
			</Text>
		</Glass>
	);
}

const styles = StyleSheet.create({ pill: { alignSelf: 'flex-start', paddingHorizontal: space.m, paddingVertical: space.xs } });
