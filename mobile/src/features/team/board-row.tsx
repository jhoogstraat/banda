import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { usePeople } from '@/state/inbox';
import { ago } from '@web/format.ts';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { doing, projectName, titleOf } from '@web/projects.ts';
import { gutter, SectionTitle, Separator, Shelf, space, Tap, Text, ThreadLine, threadLabel, type Line } from '@/ui';

/** A thread on the board: what it is up to, where, and who is in it now. */
function BoardRow({ thread: t, now }: { thread: Thread; now: number }) {
	const { me, name } = usePeople();
	const line: Line = { thread: t, title: titleOf(t), state: doing(t, me?.id, name), about: projectName(t.repoUrl), age: ago(t.activity?.time ?? t.updatedAt, now), unread: t.unread };
	return (
		<Tap fills href={`/t/${t.id}`} label={threadLabel(line, name)}>
			<View style={styles.row}>
				<ThreadLine {...line} />
			</View>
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
				<SectionTitle title={name} trailing={<Text kind="sub" tone="muted">{list.length}</Text>} style={styles.name} />
			)}
			{open &&
				shown.map((t, i) => (
					<View key={t.id}>
						{i > 0 && <Separator inset={gutter + space.l} />}
						<BoardRow thread={t} now={now} />
					</View>
				))}
			{open && shown.length < list.length && <Shelf title="Show all" count={list.length} open={false} onToggle={() => setAll(true)} />}
		</View>
	);
}

const styles = StyleSheet.create({
	row: { paddingHorizontal: gutter, paddingVertical: space.s },
	name: { paddingTop: space.m, paddingBottom: 0 }
});
