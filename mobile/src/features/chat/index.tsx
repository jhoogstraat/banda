import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useSharedValue } from 'react-native-reanimated';
import { Composer } from '@/features/composer';
import { useStore } from '@/state/store';
import { useThread, type OpenThread } from '@/state/thread';
import { color, Empty, gutter, LoadState, radius, space } from '@/ui';
import { Feed } from './feed';
import { Header } from './header';
import { Open } from './open';
import { Strip } from './strip';

/** A thread's page: its chat, with the composer over the bottom. `?seq=` opens it at that event. */
export function ThreadScreen() {
	const { id, seq } = useLocalSearchParams<{ id: string; seq?: string }>();
	const open = useThread(id);
	const { missing, error, ready } = useStore(open.state, (s) => ({ missing: s.missing, error: s.thread ? '' : s.loadError, ready: s.ready }));
	const at = useTarget(open, ready, seq);
	const header = useHeaderHeight();
	const [strip, setStrip] = useState(0);
	const [bottom, setBottom] = useState(0);
	const covered = useSharedValue(0);

	if (missing)
		return (
			<View style={styles.middle}>
				<Stack.Screen options={{ title: '' }} />
				<Empty icon="questionmark.circle" title="Thread not found" text="It doesn't exist, it was deleted, or the link is wrong." />
			</View>
		);
	if (error)
		return (
			<View style={styles.middle}>
				<Stack.Screen options={{ title: '' }} />
				<LoadState error={error} retry={open.load} />
			</View>
		);
	return (
		<Open value={open}>
			<Header open={open} />
			<View style={styles.page}>
				{ready && at !== 'finding' ? <Feed key={at} at={at} top={header + strip} bottom={bottom} covered={covered} /> : <Skeleton top={header} />}
				<View style={[styles.strip, { top: header }]} pointerEvents="box-none" onLayout={(e) => setStrip(e.nativeEvent.layout.height)}>
					<Strip />
				</View>
				<Composer
					open={open}
					onHeight={(height) => {
						covered.value = height;
						setBottom(height);
					}}
				/>
			</View>
		</Open>
	);
}

/** The key of the row that shows event `seq`, 'finding' while older history loads down to it; nothing if it isn't there. */
function useTarget(open: OpenThread, ready: boolean, seq: string | undefined) {
	const [found, setFound] = useState<{ seq: string; key?: number }>();
	const wanted = seq && /^\d+$/.test(seq) ? seq : undefined;
	useEffect(() => {
		let gone = false;
		if (wanted && ready) open.find(BigInt(wanted)).then((key) => gone || setFound({ seq: wanted, key }));
		return () => void (gone = true);
	}, [open, ready, wanted]);
	if (!wanted) return undefined;
	return found?.seq === wanted ? found.key : 'finding';
}

const Skeleton = ({ top }: { top: number }) => (
	<View style={[styles.skeleton, { paddingTop: top + space.xl }]} accessible accessibilityLabel="Loading">
		{(['70%', '100%', '45%', '90%', '60%'] as const).map((width) => (
			<View key={width} style={[styles.bone, { width }]} />
		))}
	</View>
);

const styles = StyleSheet.create({
	page: { flex: 1 },
	middle: { flex: 1, justifyContent: 'center' },
	strip: { position: 'absolute', left: 0, right: 0 },
	skeleton: { flex: 1, paddingHorizontal: gutter, gap: space.l },
	bone: { height: 16, borderRadius: radius.s, backgroundColor: color.muted }
});
