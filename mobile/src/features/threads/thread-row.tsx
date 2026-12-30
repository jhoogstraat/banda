import { memo, useRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { threadActions } from '@/features/run';
import { useWaiting, usePeople } from '@/state/inbox';
import { settle } from '@/state/shelve';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { ago } from '@web/format.ts';
import { raceTitle } from '@web/inbox.ts';
import { projectName, statusWords, titleOf } from '@web/projects.ts';
import { color, gutter, haptic, HeldLink, Icon, Row, sheet, space, Tap, Text, ThreadLine, threadLabel, type Line, type SFSymbol } from '@/ui';

/** Android's ripple is drawn on the row's back, under its words. */
const ripples = Platform.OS === 'android';

export type RowProps = {
	thread: Thread;
	/** Depth in its family: a sub-thread sits under its parent. */
	depth: number;
	/** A teammate's thread: says whose. */
	byline?: boolean;
	/** The race whose tries this row stands for. */
	race?: string;
	unread: boolean;
	/** How many sub-threads or tries it folds, and whether they show. */
	folds: number;
	open: boolean;
};

/** A thread in the list: title and age, then what it is up to. Swipes settle and snooze it; a long press has the rest. */
export const ThreadRow = memo(function ThreadRow({ thread: t, now, depth, byline, race, unread, folds, open, onFold }: RowProps & { now: number; onFold: (id: string) => void }) {
	const { me, name } = usePeople();
	const wait = useWaiting(t);
	const swipe = useRef<SwipeableMethods>(null);
	const line: Line = {
		thread: t,
		title: race ? raceTitle(t) : titleOf(t),
		// Ready, paused and settled are what the list's sections say.
		state: wait || (t.status === Status.ERRORED || t.status === Status.WORKING || t.status === Status.STARTING ? statusWords[t.status]! : ''),
		about: [race && `${folds} tries`, byline && name(t.ownerId), t.envWaiting && !race ? t.envWaiting : projectName(t.repoUrl)].filter(Boolean).join(' · '),
		age: ago(t.updatedAt, now),
		unread,
		race: !!race
	};

	const settleIt = () => {
		swipe.current?.close();
		settle(t);
	};
	const snoozeIt = () => {
		swipe.current?.close();
		router.push(`/t/${t.id}/snooze`);
	};
	const groups = race ? [] : threadActions(t, me?.id, 'list');

	const row = (
		<Pressable
			android_ripple={{ color: color.pressed }}
			style={ripples && styles.back}
			accessibilityRole="button"
			accessibilityLabel={threadLabel(line, name)}
			accessibilityActions={race ? undefined : [
				{ name: 'settle', label: t.settled ? 'Unsettle' : 'Settle' },
				{ name: 'snooze', label: 'Snooze' }
			]}
			onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'settle' ? settleIt() : snoozeIt())}
		>
			{/* Link passes its own props down and drops a style that is a function, so the look sits inside. */}
			{({ pressed }) => (
				<View style={[styles.row, { paddingLeft: gutter + depth * space.l }, !ripples && [styles.back, pressed && { backgroundColor: color.pressed }]]}>
					<ThreadLine {...line} />
				</View>
			)}
		</Pressable>
	);

	return (
		<Row gap={0} style={styles.wrap}>
			<ReanimatedSwipeable
				ref={swipe}
				containerStyle={styles.swipe}
				friction={1.6}
				overshootFriction={8}
				leftThreshold={72}
				rightThreshold={72}
				renderLeftActions={() => <Behind icon={t.settled ? 'tray.and.arrow.up' : 'checkmark'} label={t.settled ? 'Unsettle' : 'Settle'} />}
				renderRightActions={() => <Behind icon="moon.zzz" label="Snooze" />}
				onSwipeableWillOpen={() => haptic.tap()}
				onSwipeableOpen={(side) => (String(side) === 'right' ? settleIt() : snoozeIt())}
				enabled={!race}
			>
				<HeldLink href={race ? `/compare?race=${race}` : `/t/${t.id}`} title={line.title} groups={groups}>
					{row}
				</HeldLink>
			</ReanimatedSwipeable>
			{folds > 0 && (
				<Tap label={`${open ? 'Fold' : 'Unfold'} ${folds} ${race ? 'tries' : folds === 1 ? 'sub-thread' : 'sub-threads'}`} open={open} onPress={() => (haptic.pick(), onFold(race ?? t.id))} style={styles.fold}>
					<Text kind="sub" tone="muted">
						{folds}
					</Text>
					<Icon name={open ? 'chevron.down' : 'chevron.right'} size={12} color={color.mutedFg} weight="semibold" />
				</Tap>
			)}
		</Row>
	);
});

/** What shows behind a row while it is swiped. */
const Behind = ({ icon, label }: { icon: SFSymbol; label: string }) => (
	<View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.behind}>
		<Icon name={icon} size={18} color={color.fg} />
		<Text kind="caption" weight="600">
			{label}
		</Text>
	</View>
);

const styles = sheet(() => ({
	wrap: { alignItems: 'stretch', backgroundColor: color.bg },
	swipe: { flex: 1 },
	row: { minHeight: 64, justifyContent: 'center', paddingRight: gutter, paddingVertical: space.s },
	/** Behind the row, over what a swipe shows. */
	back: { backgroundColor: color.bg },
	fold: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, minWidth: 52, paddingRight: gutter },
	behind: { width: 88, alignItems: 'center', justifyContent: 'center', gap: space.xs, backgroundColor: color.muted }
}));
