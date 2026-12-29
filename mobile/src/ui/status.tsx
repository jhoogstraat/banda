import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, ReduceMotion, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { Text } from './text';
import { color, type Tone } from './theme';

const words: Partial<Record<Status, [string, Tone]>> = {
	[Status.STARTING]: ['Starting', 'muted'],
	[Status.WORKING]: ['Working', 'muted'],
	[Status.AWAITING_INPUT]: ['Ready', 'muted'],
	[Status.ERRORED]: ['Failed', 'destructive'],
	[Status.SUSPENDED]: ['Paused', 'muted']
};
export const statusWord = (s: Status) => words[s]?.[0] ?? '';

/** A thread's state as a dot: yellow when it waits on a person (`waiting`), breathing while the agent works. */
export function StatusDot({ status, waiting, size = 8 }: { status: Status; waiting?: boolean; size?: number }) {
	const busy = !waiting && (status === Status.WORKING || status === Status.STARTING);
	const fade = useSharedValue(1);
	useEffect(() => {
		if (busy) fade.value = withRepeat(withTiming(0.3, { duration: 900 }), -1, true, undefined, ReduceMotion.System);
		else {
			cancelAnimation(fade);
			fade.value = 1;
		}
	}, [busy, fade]);
	const breathing = useAnimatedStyle(() => ({ opacity: fade.value }));
	const fill = waiting ? color.attention : status === Status.ERRORED ? color.destructive : status === Status.WORKING ? color.fg : status === Status.SUSPENDED ? undefined : color.mutedFg;
	return <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: fill }, !fill && styles.hollow, breathing]} />;
}

/** The dot with its word: "Waiting for you · Bash" on the yellow marker, else the state. */
export function StatusMark({ status, waiting = '' }: { status: Status; waiting?: string }) {
	const [word, tone] = words[status] ?? ['', 'muted'];
	return (
		<View style={styles.mark}>
			<StatusDot status={status} waiting={!!waiting} />
			<Text kind="sub" tone={waiting ? 'attention' : tone} weight={waiting ? '600' : undefined} numberOfLines={1} style={styles.word}>
				{waiting || word}
			</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	hollow: { borderWidth: 1.5, borderColor: color.mutedFg },
	mark: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
	word: { flexShrink: 1 }
});
