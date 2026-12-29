import { memo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Link, router } from 'expo-router';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { threadActions } from '@/features/run';
import { useWaiting, usePeople } from '@/state/inbox';
import { settle } from '@/state/shelve';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { ago } from '@web/format.ts';
import { raceTitle } from '@web/inbox.ts';
import { projectName } from '@web/projects.ts';
import { color, gutter, haptic, Icon, PullChip, Row, space, StatusDot, statusWord, Tap, Text, type SFSymbol } from '@/ui';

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
	const title = race ? raceTitle(t) : t.title || projectName(t.repoUrl);
	const failed = t.status === Status.ERRORED;
	const state = wait || (failed || t.status === Status.WORKING || t.status === Status.STARTING ? statusWord(t.status) : '');
	const about = [race && `${folds} tries`, byline && name(t.ownerId), t.envWaiting && !race ? t.envWaiting : projectName(t.repoUrl)].filter(Boolean).join(' · ');
	const age = ago(t.updatedAt, now);
	const quiet = !unread && !wait && (t.settled || t.status === Status.SUSPENDED);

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
			accessibilityRole="button"
			accessibilityLabel={[unread && 'Unread', title, state, about, age].filter(Boolean).join(', ')}
			accessibilityActions={race ? undefined : [
				{ name: 'settle', label: t.settled ? 'Unsettle' : 'Settle' },
				{ name: 'snooze', label: 'Snooze' }
			]}
			onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'settle' ? settleIt() : snoozeIt())}
		>
			{/* Link passes its own props down and drops a style that is a function, so the look sits inside. */}
			{({ pressed }) => (
				<View style={[styles.row, { paddingLeft: gutter + depth * space.l }, pressed && { backgroundColor: color.pressed }]}>
					<Row gap={6}>
						{unread && <View style={styles.unread} />}
						<Text oneLine weight={unread ? '600' : undefined} tone={quiet ? 'muted' : 'default'} fill>
							{title}
						</Text>
						<Text kind="sub" tone="muted" digits>
							{age}
						</Text>
					</Row>
					<Row gap={6}>
						{!!state && <StatusDot status={t.status} waiting={!!wait} />}
						<Text kind="sub" tone="muted" numberOfLines={1} fill>
							{!!state && (
								<Text kind="sub" tone={wait ? 'attention' : failed ? 'destructive' : 'muted'} weight={wait ? '600' : undefined}>
									{state}
									{about ? '  ' : ''}
								</Text>
							)}
							{about}
						</Text>
						{t.pullRequest && !race && <PullChip pr={t.pullRequest} />}
					</Row>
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
				<Link href={race ? `/compare?race=${race}` : `/t/${t.id}`} asChild>
					{groups.length ? <Link.Trigger>{row}</Link.Trigger> : row}
					{groups.length > 0 && (
						<Link.Menu>
							{groups.map((g, i) => (
								<Link.Menu key={i} inline>
									{g.map((a) => (
										<Link.MenuAction key={a.id} title={a.title} icon={a.icon} destructive={a.destructive} disabled={a.disabled} onPress={a.run} />
									))}
								</Link.Menu>
							))}
						</Link.Menu>
					)}
				</Link>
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
	<View accessibilityElementsHidden style={styles.behind}>
		<Icon name={icon} size={18} color={color.fg} />
		<Text kind="caption" weight="600">
			{label}
		</Text>
	</View>
);

const styles = StyleSheet.create({
	wrap: { alignItems: 'stretch', backgroundColor: color.bg },
	swipe: { flex: 1 },
	row: { minHeight: 62, justifyContent: 'center', gap: 2, paddingRight: gutter, paddingVertical: 10, backgroundColor: color.bg },
	unread: { position: 'absolute', left: -11, width: 7, height: 7, borderRadius: 4, backgroundColor: color.fg },
	fold: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minWidth: 52, paddingRight: gutter },
	behind: { width: 88, alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: color.muted }
});
