import { useState, type ReactNode } from 'react';
import { Platform, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import type { Overlap } from '@web/gen/banda/v1/banda_pb.js';
import { statusWords, titleOf, waitingFor } from '@web/projects.ts';
import { api } from '@/api/client';
import { inbox, usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { useLoad } from '@/state/use-load';
import { Avatar, Button, color, Column, Glass, gutter, Icon, Over, radius, Row, sheet, space, StatusDot, Tap, Text, touch, type SFSymbol, type Tone } from '@/ui';
import { useOpen } from './open';

const none: Overlap[] = [];

/** Under the header, over the chat: where this thread came from, its tries, what it overlaps with and its sub-threads. */
export function Strip() {
	const open = useOpen();
	const { parentId, parentTitle, from, race, overlaps } = useStore(open.state, ({ thread: t }) => ({
		parentId: t?.parentId,
		parentTitle: t?.parentTitle,
		from: t?.forkedFrom,
		race: t?.raceId,
		overlaps: t?.overlaps ?? none
	}));
	const { me, name } = usePeople();
	const children = useChildren(open.id);
	const [overlapping, setOverlapping] = useState(false);
	if (!parentId && !from && !race && !overlaps.length && !children.length) return null;
	return (
		<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip} style={styles.bar}>
			{!!parentId && <Pill icon="arrow.turn.left.up" text={`From ${parentTitle || 'its parent'}`} onPress={() => router.push(`/t/${parentId}`)} />}
			{!!from && <Pill icon="arrow.triangle.branch" text={`Forked from ${from.title || 'another thread'} after turn ${from.turn}`} onPress={() => router.push(`/t/${from.threadId}`)} />}
			{!!race && <Pill icon="flag.checkered" text="Compare tries" onPress={() => router.push(`/compare?race=${race}`)} />}
			{overlaps.length > 0 && <Pill icon="exclamationmark.triangle" tone="warning" text={`Overlaps with ${overlaps.length} thread${overlaps.length > 1 ? 's' : ''}`} onPress={() => setOverlapping(true)} />}
			{children.map((c) => (
				<Pill key={c.id} mark={<StatusDot status={c.status} waiting={!!waitingFor(c, me?.id, name)} />} text={titleOf(c)} says={waitingFor(c, me?.id, name) || statusWords[c.status]} bold={c.unread} onPress={() => router.push(`/t/${c.id}`)} />
			))}
			{overlapping && <Overlaps list={overlaps} onClose={() => setOverlapping(false)} />}
		</ScrollView>
	);
}

function Pill({ icon, mark, text, says, tone = 'default', bold, onPress }: { icon?: SFSymbol; mark?: ReactNode; text: string; /** What the mark shows, for VoiceOver. */ says?: string; tone?: Tone; bold?: boolean; onPress: () => void }) {
	return (
		<Glass interactive style={styles.glass}>
			<Tap label={[text, says, bold && 'unread'].filter(Boolean).join(', ')} onPress={onPress} hitSlop={6}>
				<Row style={styles.pill}>
					{icon ? <Icon name={icon} size={13} tone={tone} /> : mark}
					<Text kind="foot" tone={tone} weight={bold ? '700' : '500'} numberOfLines={1} shrink>
						{text}
					</Text>
				</Row>
			</Tap>
		</Glass>
	);
}

/** Other active threads on the same repository and base branch that change some of the same files. */
function Overlaps({ list, onClose }: { list: Overlap[]; onClose: () => void }) {
	const { name } = usePeople();
	const insets = useSafeAreaInsets();
	const go = (path: Href) => () => {
		onClose();
		router.push(path);
	};
	return (
		<Over title="Overlaps" onClose={onClose}>
			<ScrollView contentContainerStyle={[styles.sheet, Platform.OS === 'android' && { paddingTop: 0, paddingBottom: insets.bottom + space.l }]} style={styles.page}>
				{Platform.OS === 'ios' && (
					<Row>
						<Text kind="title" accessibilityRole="header" fill>
							Overlaps
						</Text>
						<Button title="Done" look="plain" onPress={onClose} />
					</Row>
				)}
				<Text kind="sub" tone="muted">
					Other threads that change some of the same files.
				</Text>
				{list.map((o) => (
					<Column key={o.threadId} gap={0} style={styles.overlap}>
						<Tap accessibilityRole="link" onPress={go(`/t/${o.threadId}`)}>
							<Row gap={space.m} style={styles.line}>
								<Avatar name={name(o.ownerId)} size={28} />
								<Column gap={0} fill>
									<Text kind="callout" weight="600" numberOfLines={2}>
										{titleOf(o)}
									</Text>
									<Text kind="foot" tone="muted">
										{name(o.ownerId)}
									</Text>
								</Column>
								<StatusDot status={o.status} />
							</Row>
						</Tap>
						{o.paths.map((p) => (
							<Tap key={p} accessibilityRole="link" hint="Shows it in that thread’s diff" onPress={go(`/t/${o.threadId}/diff?file=${encodeURIComponent(p)}`)}>
								<Row style={[styles.line, styles.path]}>
									<Text kind="code" numberOfLines={2} ellipsizeMode="head" fill>
										{p}
									</Text>
									<Icon name="chevron.right" size={11} tone="muted" />
								</Row>
							</Tap>
						))}
					</Column>
				))}
			</ScrollView>
		</Over>
	);
}

/** My own sub-threads stay live through the inbox; teammates' ones load again with the thread's lineage events. */
function useChildren(threadId: string) {
	const lineage = useStore(useOpen().state, (s) => s.lineage);
	const live = useStore(inbox, (s) => s.list.filter((t) => t.parentId === threadId));
	const { data } = useLoad(() => api.listThreads({ parentId: threadId }), [threadId, lineage]);
	const fetched = data?.threads ?? [];
	return [...live, ...fetched.filter((f) => !live.some((l) => l.id === f.id))];
}

const styles = sheet(() => ({
	bar: { flexGrow: 0 },
	strip: { paddingHorizontal: gutter, paddingVertical: space.s, gap: space.s },
	glass: { borderRadius: radius.full },
	pill: { minHeight: 34, maxWidth: 260, paddingHorizontal: space.m },
	page: { backgroundColor: color.bg },
	sheet: { padding: gutter, paddingTop: space.l, gap: space.m, paddingBottom: space.xxl },
	overlap: { paddingTop: space.s },
	line: { minHeight: touch },
	path: { paddingLeft: 40 }
}));
