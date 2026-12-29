import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import type { Overlap, Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { inbox, usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { Avatar, Button, color, Glass, gutter, Icon, radius, space, StatusDot, Text, touch, type SFSymbol, type Tone } from '@/ui';
import { useOpen } from './open';

const none: Overlap[] = [];

/** Under the header, over the chat: where this thread came from, its tries, what it overlaps with and its sub-threads. */
export function Strip() {
	const open = useOpen();
	const { parentId, parentTitle, from, turn, race, overlaps } = useStore(open.state, ({ thread: t }) => ({
		parentId: t?.parentId,
		parentTitle: t?.parentTitle,
		from: t?.forkedFrom?.threadId,
		turn: t?.forkedFrom?.turn,
		race: t?.raceId,
		overlaps: t?.overlaps ?? none
	}));
	const source = useTitle(from);
	const children = useChildren(open.id);
	const [overlapping, setOverlapping] = useState(false);
	if (!parentId && !from && !race && !overlaps.length && !children.length) return null;
	return (
		<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip} style={styles.bar}>
			{!!parentId && <Pill icon="arrow.turn.left.up" text={`From ${parentTitle || 'its parent'}`} onPress={() => router.push(`/t/${parentId}`)} />}
			{!!from && <Pill icon="arrow.triangle.branch" text={`Forked from ${source || 'another thread'} after turn ${turn}`} onPress={() => router.push(`/t/${from}`)} />}
			{!!race && <Pill icon="rectangle.split.2x1" text="Compare tries" onPress={() => router.push(`/compare?race=${race}`)} />}
			{overlaps.length > 0 && <Pill icon="exclamationmark.triangle" tone="warning" text={`Overlaps with ${overlaps.length} thread${overlaps.length > 1 ? 's' : ''}`} onPress={() => setOverlapping(true)} />}
			{children.map((c) => (
				<Pill key={c.id} mark={<StatusDot status={c.status} waiting={c.permissionPending} />} text={c.title || 'Untitled thread'} bold={c.unread} onPress={() => router.push(`/t/${c.id}`)} />
			))}
			{overlapping && <Overlaps list={overlaps} onClose={() => setOverlapping(false)} />}
		</ScrollView>
	);
}

function Pill({ icon, mark, text, tone = 'default', bold, onPress }: { icon?: SFSymbol; mark?: ReactNode; text: string; tone?: Tone; bold?: boolean; onPress: () => void }) {
	return (
		<Glass interactive style={styles.glass}>
			<Pressable accessibilityRole="button" accessibilityLabel={bold ? `${text}, unread` : text} onPress={onPress} hitSlop={6} style={styles.pill}>
				{icon ? <Icon name={icon} size={13} tone={tone} /> : mark}
				<Text kind="foot" tone={tone} weight={bold ? '700' : '500'} numberOfLines={1} style={styles.shrink}>
					{text}
				</Text>
			</Pressable>
		</Glass>
	);
}

/** Other active threads on the same repository and base branch that change some of the same files. */
function Overlaps({ list, onClose }: { list: Overlap[]; onClose: () => void }) {
	const { name } = usePeople();
	const go = (path: string) => () => {
		onClose();
		router.push(path as never);
	};
	return (
		<Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
			<ScrollView contentContainerStyle={styles.sheet} style={styles.page}>
				<View style={styles.head}>
					<Text kind="title" accessibilityRole="header" style={styles.shrink}>
						Overlaps
					</Text>
					<Button title="Done" look="plain" onPress={onClose} />
				</View>
				<Text kind="sub" tone="muted">
					Other threads that change some of the same files.
				</Text>
				{list.map((o) => (
					<View key={o.threadId} style={styles.overlap}>
						<Pressable accessibilityRole="link" onPress={go(`/t/${o.threadId}`)} style={({ pressed }) => [styles.thread, pressed && { opacity: 0.6 }]}>
							<Avatar name={name(o.ownerId)} size={28} />
							<View style={styles.fill}>
								<Text kind="callout" weight="600" numberOfLines={2}>
									{o.title || 'Untitled thread'}
								</Text>
								<Text kind="foot" tone="muted">
									{name(o.ownerId)}
								</Text>
							</View>
							<StatusDot status={o.status} />
						</Pressable>
						{o.paths.map((p) => (
							<Pressable key={p} accessibilityRole="link" accessibilityHint="Shows it in that thread’s diff" onPress={go(`/t/${o.threadId}/diff?file=${encodeURIComponent(p)}`)} style={({ pressed }) => [styles.path, pressed && { opacity: 0.6 }]}>
								<Text kind="code" numberOfLines={2} ellipsizeMode="head" style={styles.fill}>
									{p}
								</Text>
								<Icon name="chevron.right" size={11} tone="muted" />
							</Pressable>
						))}
					</View>
				))}
			</ScrollView>
		</Modal>
	);
}

function useTitle(id: string | undefined) {
	const known = useStore(inbox, (s) => s.list.find((t) => t.id === id)?.title ?? '');
	const [title, setTitle] = useState('');
	useEffect(() => {
		// Without it the strip says "another thread": it may be gone, or not mine to see.
		if (id && !known) api.getThread({ threadId: id }).then((r) => setTitle(r.thread?.title ?? ''), () => {});
	}, [id, known]);
	return known || title;
}

/** My own sub-threads stay live through the inbox; teammates' ones load again with the thread's lineage events. */
function useChildren(threadId: string) {
	const lineage = useStore(useOpen().state, (s) => s.lineage);
	const live = useStore(inbox, (s) => s.list.filter((t) => t.parentId === threadId));
	const [fetched, setFetched] = useState<Thread[]>([]);
	useEffect(() => {
		api.lineageChildren({ threadId }).then((r) => setFetched(r.threads), () => {});
	}, [threadId, lineage]);
	return [...live, ...fetched.filter((f) => !live.some((l) => l.id === f.id))];
}

const styles = StyleSheet.create({
	bar: { flexGrow: 0 },
	strip: { paddingHorizontal: gutter, paddingVertical: space.s, gap: space.s },
	glass: { borderRadius: radius.full },
	pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, maxWidth: 260, paddingHorizontal: space.m },
	shrink: { flexShrink: 1 },
	fill: { flex: 1 },
	page: { backgroundColor: color.bg },
	sheet: { padding: gutter, paddingTop: space.l, gap: space.m, paddingBottom: space.xxl },
	head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
	overlap: { paddingTop: space.s },
	thread: { flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: touch },
	path: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: touch, paddingLeft: 40 }
});
