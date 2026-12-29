import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useWaiting, usePeople } from '@/state/inbox';
import { ago } from '@web/format.ts';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { doing, projectName } from '@web/projects.ts';
import { Avatar, color, gutter, Icon, PullChip, Separator, Shelf, space, StatusDot, Text } from '@/ui';

/** A thread on the board: what it is up to, where, and who is in it now. */
export function BoardRow({ thread: t, now }: { thread: Thread; now: number }) {
	const { me, name } = usePeople();
	const wait = useWaiting(t);
	const line = doing(t, me?.id, name);
	const overlaps = t.overlaps.map((o) => o.title || 'Untitled thread').join(', ');
	const here = t.presentUserIds.map(name).join(', ');
	return (
		<Pressable
			onPress={() => router.push(`/t/${t.id}`)}
			accessibilityRole="button"
			accessibilityLabel={[t.unread && 'Unread', t.title || 'Untitled thread', line, projectName(t.repoUrl), ago(t.activity?.time ?? t.updatedAt, now), overlaps && `Overlaps with ${overlaps}`, here && `Here now: ${here}`].filter(Boolean).join(', ')}
			style={({ pressed }) => [styles.row, pressed && { backgroundColor: color.pressed }]}
		>
			<View style={styles.line}>
				<StatusDot status={t.status} waiting={!!wait} />
				<Text oneLine weight={t.unread ? '600' : undefined} tone={t.status === Status.SUSPENDED ? 'muted' : 'default'} style={styles.grow}>
					{t.title || 'Untitled thread'}
				</Text>
				<Text kind="sub" tone="muted">
					{ago(t.activity?.time ?? t.updatedAt, now)}
				</Text>
			</View>
			{!!line && (
				<Text kind="sub" tone={wait ? 'attention' : t.status === Status.ERRORED ? 'destructive' : 'muted'} weight={wait ? '600' : undefined} numberOfLines={t.envWaiting ? undefined : 1} style={styles.indent}>
					{line}
				</Text>
			)}
			<View style={[styles.line, styles.indent]}>
				<Text kind="foot" tone="muted" numberOfLines={1} style={styles.shrink}>
					{projectName(t.repoUrl)}
				</Text>
				{t.pullRequest && <PullChip pr={t.pullRequest} />}
				{t.overlaps.length > 0 && (
					<View style={styles.overlap}>
						<Icon name="arrow.triangle.branch" size={12} tone="warning" />
						<Text kind="foot" tone="warning">
							{t.overlaps.length}
						</Text>
					</View>
				)}
				<View style={styles.faces}>
					{t.presentUserIds.slice(0, 3).map((u) => (
						<Avatar key={u} name={name(u)} size={20} />
					))}
				</View>
			</View>
		</Pressable>
	);
}

/** One group of a person's threads, the first `max` until unfolded; with `folded` only its count. */
export function BoardGroup({ name, list, now, max = Infinity, folded }: { name: string; list: Thread[]; now: number; max?: number; folded?: boolean }) {
	const [open, setOpen] = useState(!folded);
	const [all, setAll] = useState(false);
	if (!list.length) return null;
	const shown = all ? list : list.slice(0, max);
	return (
		<View accessibilityLabel={name}>
			{folded ? (
				<Shelf title={name} count={list.length} open={open} onToggle={() => setOpen(!open)} />
			) : (
				<Text kind="foot" tone="muted" weight="600" accessibilityRole="header" style={styles.name}>
					{name} {list.length}
				</Text>
			)}
			{open &&
				shown.map((t, i) => (
					<View key={t.id}>
						{i > 0 && <Separator inset={gutter + 16} />}
						<BoardRow thread={t} now={now} />
					</View>
				))}
			{open && shown.length < list.length && <Shelf title="Show all" count={list.length} open={false} onToggle={() => setAll(true)} />}
		</View>
	);
}

const styles = StyleSheet.create({
	row: { paddingHorizontal: gutter, paddingVertical: 10, gap: 2 },
	line: { flexDirection: 'row', alignItems: 'center', gap: space.s },
	indent: { paddingLeft: 16 },
	grow: { flex: 1 },
	shrink: { flexShrink: 1 },
	overlap: { flexDirection: 'row', alignItems: 'center', gap: 2 },
	faces: { flexDirection: 'row', marginLeft: 'auto', gap: 2 },
	name: { paddingHorizontal: gutter, paddingTop: space.m, paddingBottom: 2 }
});
