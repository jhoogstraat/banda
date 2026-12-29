import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useWaiting, usePeople } from '@/state/inbox';
import { ago } from '@web/format.ts';
import { Status, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { doing, projectName, titleOf } from '@web/projects.ts';
import { Avatar, Column, gutter, Icon, PullChip, Row, Separator, Shelf, space, StatusDot, Tap, Text } from '@/ui';

/** A thread on the board: what it is up to, where, and who is in it now. */
function BoardRow({ thread: t, now }: { thread: Thread; now: number }) {
	const { me, name } = usePeople();
	const wait = useWaiting(t);
	const line = doing(t, me?.id, name);
	const project = projectName(t.repoUrl);
	const age = ago(t.activity?.time ?? t.updatedAt, now);
	const overlaps = t.overlaps.map(titleOf).join(', ');
	const here = t.presentUserIds.map(name).join(', ');
	return (
		<Tap
			fills
			href={`/t/${t.id}`}
			label={[t.unread && 'Unread', titleOf(t), line, project, age, overlaps && `Overlaps with ${overlaps}`, here && `Here now: ${here}`].filter(Boolean).join(', ')}
		>
			<Row top style={styles.row}>
				<View style={styles.dot}>
					<StatusDot status={t.status} waiting={!!wait} />
				</View>
				<Column gap={2} fill>
					<Row>
						<Text oneLine weight={t.unread ? '600' : undefined} tone={t.status === Status.SUSPENDED ? 'muted' : 'default'} fill>
							{titleOf(t)}
						</Text>
						<Text kind="sub" tone="muted">
							{age}
						</Text>
					</Row>
					{!!line && (
						<Text kind="sub" tone={wait ? 'attention' : t.status === Status.ERRORED ? 'destructive' : 'muted'} weight={wait ? '600' : undefined} numberOfLines={t.envWaiting ? undefined : 1}>
							{line}
						</Text>
					)}
					<Row>
						<Text kind="foot" tone="muted" numberOfLines={1} shrink>
							{project}
						</Text>
						{t.pullRequest && <PullChip pr={t.pullRequest} />}
						{t.overlaps.length > 0 && (
							<Row gap={2}>
								<Icon name="arrow.triangle.branch" size={12} tone="warning" />
								<Text kind="foot" tone="warning">
									{t.overlaps.length}
								</Text>
							</Row>
						)}
						<Row gap={2} style={styles.faces}>
							{t.presentUserIds.slice(0, 3).map((u) => (
								<Avatar key={u} name={name(u)} size={20} />
							))}
						</Row>
					</Row>
				</Column>
			</Row>
		</Tap>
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
	row: { paddingHorizontal: gutter, paddingVertical: 10 },
	dot: { height: 24, justifyContent: 'center' },
	faces: { marginLeft: 'auto' },
	name: { paddingHorizontal: gutter, paddingTop: space.m, paddingBottom: 2 }
});
