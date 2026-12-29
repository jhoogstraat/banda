import { useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Link, router } from 'expo-router';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { threadActions } from '@/features/run';
import { useWaiting, usePeople } from '@/state/inbox';
import { settle } from '@/state/shelve';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { ago } from '@web/format.ts';
import { projectName } from '@web/projects.ts';
import { color, gutter, haptic, Icon, PullChip, space, StatusDot, statusWord, Text, type SFSymbol } from '@/ui';

type Props = {
	thread: Thread;
	now: number;
	/** Depth in its family: a sub-thread sits under its parent. */
	depth?: number;
	/** A teammate's thread: says whose. */
	byline?: boolean;
	/** The race whose tries this row stands for. */
	race?: { id: string; title: string; tries: number; unread: boolean };
	/** Its sub-threads or tries. */
	fold?: { count: number; open: boolean; toggle: () => void };
};

/** A thread in the list: title and age, then what it is up to. Swipes settle and snooze it; a long press has the rest. */
export function ThreadRow({ thread: t, now, depth = 0, byline, race, fold }: Props) {
	const { me, name } = usePeople();
	const wait = useWaiting(t);
	const swipe = useRef<SwipeableMethods>(null);
	const fresh = race ? race.unread : t.unread;
	const title = race ? race.title : t.title || projectName(t.repoUrl);
	const busy = t.status === Status.WORKING || t.status === Status.STARTING;
	const state = wait || (busy || t.status === Status.ERRORED ? statusWord(t.status) : '');
	const about = [race && `${race.tries} tries`, byline && name(t.ownerId), t.envWaiting && !race ? t.envWaiting : projectName(t.repoUrl)].filter(Boolean).join(' · ');
	const age = ago(t.updatedAt, now);
	const quiet = !fresh && !wait && (t.settled || t.status === Status.SUSPENDED);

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
			accessibilityLabel={[fresh && 'Unread', title, state, about, age].filter(Boolean).join(', ')}
			accessibilityActions={race ? undefined : [
				{ name: 'settle', label: t.settled ? 'Unsettle' : 'Settle' },
				{ name: 'snooze', label: 'Snooze' }
			]}
			onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'settle' ? settleIt() : snoozeIt())}
		>
			{/* Link passes its own props down and drops a style that is a function, so the look sits inside. */}
			{({ pressed }) => (
				<View style={[styles.row, { paddingLeft: gutter + depth * space.l }, pressed && { backgroundColor: color.pressed }]}>
					<View style={styles.line}>
						{fresh && <View style={styles.unread} />}
						<Text oneLine weight={fresh ? '600' : undefined} tone={quiet ? 'muted' : 'default'} style={styles.title}>
							{title}
						</Text>
						<Text kind="sub" tone="muted" style={styles.age}>
							{age}
						</Text>
					</View>
					<View style={styles.line}>
						{!!state && <StatusDot status={t.status} waiting={!!wait} />}
						<Text kind="sub" tone="muted" numberOfLines={1} style={styles.title}>
							{!!state && (
								<Text kind="sub" tone={wait ? 'attention' : t.status === Status.ERRORED ? 'destructive' : 'muted'} weight={wait ? '600' : undefined}>
									{state}
									{about ? '  ' : ''}
								</Text>
							)}
							{about}
						</Text>
						{t.pullRequest && !race && <PullChip pr={t.pullRequest} />}
					</View>
				</View>
			)}
		</Pressable>
	);

	return (
		<View style={styles.wrap}>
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
				<Link href={race ? `/compare?race=${race.id}` : `/t/${t.id}`} asChild>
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
			{fold && (
				<Pressable
					onPress={() => (haptic.pick(), fold.toggle())}
					accessibilityRole="button"
					accessibilityLabel={`${fold.open ? 'Fold' : 'Unfold'} ${fold.count} ${race ? 'tries' : fold.count === 1 ? 'sub-thread' : 'sub-threads'}`}
					accessibilityState={{ expanded: fold.open }}
					style={({ pressed }) => [styles.fold, pressed && { opacity: 0.5 }]}
				>
					<Text kind="sub" tone="muted">
						{fold.count}
					</Text>
					<Icon name={fold.open ? 'chevron.down' : 'chevron.right'} size={12} color={color.mutedFg} weight="semibold" />
				</Pressable>
			)}
		</View>
	);
}

/** What shows behind a row while it is swiped. */
function Behind({ icon, label }: { icon: SFSymbol; label: string }) {
	return (
		<View accessibilityElementsHidden style={styles.behind}>
			<Icon name={icon} size={18} color={color.fg} />
			<Text kind="caption" weight="600">
				{label}
			</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	wrap: { flexDirection: 'row', backgroundColor: color.bg },
	swipe: { flex: 1 },
	row: { minHeight: 62, justifyContent: 'center', gap: 2, paddingRight: gutter, paddingVertical: 10, backgroundColor: color.bg },
	line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
	title: { flex: 1 },
	age: { fontVariant: ['tabular-nums'] },
	unread: { position: 'absolute', left: -11, width: 7, height: 7, borderRadius: 4, backgroundColor: color.fg },
	fold: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minWidth: 52, paddingRight: gutter },
	behind: { width: 88, alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: color.muted }
});
