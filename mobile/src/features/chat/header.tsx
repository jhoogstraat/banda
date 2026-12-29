import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Button as Item, Host, Menu, RNHostView, Section } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { parseDiff } from '@web/diff.ts';
import { noun } from '@web/pullrequests.ts';
import { isSnoozed } from '@web/snooze.ts';
import { threadActions } from '@/features/run';
import { usePeople, useWaiting } from '@/state/inbox';
import { useStore } from '@/state/store';
import type { OpenThread } from '@/state/thread';
import { color, haptic, Icon, space, StatusDot, statusWord, Text, touch } from '@/ui';

/** The thread's header: its title opens the thread's menu, the buttons on the right what belongs to its work. */
export function Header({ open }: { open: OpenThread }) {
	const { me } = usePeople();
	const { title, forge, owner, repo, pull } = useStore(open.state, ({ thread: t }) => ({ title: t?.title ?? '', forge: t?.forge ?? '', owner: !!me && t?.ownerId === me.id, repo: !!t?.repoUrl, pull: !!t?.pullRequest }));
	const page = (name: string) => () => router.push(`/t/${open.id}/${name}` as never);
	const pullTitle = noun(forge);
	return (
		<>
			{/* `title` names this page in the back button of the next one. */}
			<Stack.Screen options={{ title, headerTitle: () => <Title open={open} /> }} />
			<Stack.Toolbar placement="right">
				{repo && (
					<Stack.Toolbar.View>
						<Changes open={open} />
					</Stack.Toolbar.View>
				)}
				<Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Files and tools">
					<Stack.Toolbar.MenuAction icon="folder" onPress={page('files')}>
						Files
					</Stack.Toolbar.MenuAction>
					<Stack.Toolbar.MenuAction icon="terminal" hidden={!owner} onPress={page('terminal')}>
						Terminal
					</Stack.Toolbar.MenuAction>
					<Stack.Toolbar.MenuAction icon="macwindow" onPress={page('browser')}>
						Preview
					</Stack.Toolbar.MenuAction>
					<Stack.Toolbar.MenuAction icon="arrow.triangle.pull" hidden={!pull} onPress={page('pull')}>
						{pullTitle[0].toUpperCase() + pullTitle.slice(1)}
					</Stack.Toolbar.MenuAction>
				</Stack.Toolbar.Menu>
			</Stack.Toolbar>
		</>
	);
}

/**
 * Keeps the title readable over the feed: the header blurs what scrolls under it, up to a line. The native screen looks
 * for the scroll view only when this option changes, so it does once the feed is there.
 */
export function Edge() {
	const [on, setOn] = useState(false);
	useEffect(() => {
		const frame = requestAnimationFrame(() => setOn(true));
		return () => cancelAnimationFrame(frame);
	}, []);
	return <Stack.Screen options={{ scrollEdgeEffects: { top: on ? 'hard' : 'soft' } }} />;
}

function Title({ open }: { open: OpenThread }) {
	const { width } = useWindowDimensions();
	const { me, name } = usePeople();
	const { thread, offline } = useStore(open.state, (s) => ({ thread: s.thread, offline: s.offline }));
	const waiting = useWaiting(thread);
	if (!thread) return null;
	const groups = threadActions(thread, me?.id, 'thread');
	const state = offline ? 'Reconnecting…' : waiting || [thread.ownerId !== me?.id && name(thread.ownerId), thread.settled ? 'Settled' : isSnoozed(thread) ? 'Snoozed' : statusWord(thread.status)].filter(Boolean).join(' · ');
	const title = thread.title || 'Untitled thread';
	const label = (
		<View style={[styles.title, { width: width - (thread.repoUrl ? 190 : 140) }]} accessible accessibilityRole={groups.length ? 'button' : 'header'} accessibilityLabel={`${title}, ${state}`} accessibilityHint={groups.length ? 'Opens the thread’s menu' : undefined}>
			<View style={styles.line}>
				<Text kind="callout" weight="600" numberOfLines={1} maxFontSizeMultiplier={1.3} style={styles.shrink}>
					{title}
				</Text>
				{groups.length > 0 && <Icon name="chevron.down" size={10} tone="muted" weight="bold" />}
			</View>
			<View style={styles.line}>
				<StatusDot status={thread.status} waiting={!!waiting} size={6} />
				<Text kind="caption" tone={waiting && !offline ? 'attention' : 'muted'} weight={waiting ? '600' : undefined} numberOfLines={1} maxFontSizeMultiplier={1.3} style={styles.shrink}>
					{state}
				</Text>
			</View>
		</View>
	);
	if (!groups.length) return label;
	return (
		<Host matchContents>
			<Menu label={<RNHostView matchContents>{label}</RNHostView>}>
				{groups.map((group, i) => (
					<Section key={i}>
						{group.map((a) => (
							<Item key={a.id} label={a.title} systemImage={a.icon} role={a.destructive ? 'destructive' : undefined} modifiers={a.disabled ? [disabled()] : undefined} onPress={a.run} />
						))}
					</Section>
				))}
			</Menu>
		</Host>
	);
}

/** Opens the diff; how much it changes, once it does. */
function Changes({ open }: { open: OpenThread }) {
	const diff = useStore(open.state, (s) => s.thread?.diff ?? '');
	const files = parseDiff(diff);
	const add = files.reduce((n, f) => n + f.add, 0);
	const del = files.reduce((n, f) => n + f.del, 0);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={add + del ? `Changes, ${add} added, ${del} removed` : 'Changes'}
			hitSlop={6}
			onPress={() => {
				haptic.pick();
				router.push({ pathname: '/t/[id]/diff', params: { id: open.id } });
			}}
			style={({ pressed }) => [styles.changes, pressed && { opacity: 0.6 }]}
		>
			{add + del ? (
				<View>
					<Text kind="caption" weight="600" maxFontSizeMultiplier={1.2} style={[styles.count, { color: color.diffAddFg }]}>
						+{short(add)}
					</Text>
					<Text kind="caption" weight="600" maxFontSizeMultiplier={1.2} style={[styles.count, { color: color.diffDelFg }]}>
						−{short(del)}
					</Text>
				</View>
			) : (
				<Icon name="plus.forwardslash.minus" size={17} />
			)}
		</Pressable>
	);
}

const short = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`);

const styles = StyleSheet.create({
	title: { minHeight: touch, justifyContent: 'center' },
	line: { flexDirection: 'row', alignItems: 'center', gap: 5 },
	shrink: { flexShrink: 1 },
	changes: { minWidth: 36, height: 36, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xs },
	count: { fontVariant: ['tabular-nums'], lineHeight: 14 }
});
