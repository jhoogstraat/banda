import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { usePeople } from '@/state/inbox';
import { ago, since } from '@web/format.ts';
import type { BriefItem, BriefResponse } from '@web/gen/banda/v1/banda_pb.js';
import { Button, Card, ErrorText, gutter, ListRow, Shelf, space, Text } from '@/ui';

/** Coming back to the tab this much later is another visit; sooner, the brief stays as it was read. */
const visit = 30 * 60_000;
const shown = 5;

/** What happened since my last visit. Loading it is seeing it: the next visit starts from here. */
export function Brief({ now }: { now: number }) {
	const { me, name } = usePeople();
	const [brief, setBrief] = useState<BriefResponse>();
	const [error, setError] = useState('');
	const [open, setOpen] = useState('Waiting on you');
	const [all, setAll] = useState<string[]>([]);
	const loaded = useRef(-Infinity);
	useFocusEffect(
		useCallback(() => {
			if (Date.now() - loaded.current < visit) return;
			let on = true;
			api.brief({}).then(
				(b) => {
					if (!on) return;
					loaded.current = Date.now();
					setBrief(b);
					setAll([]);
					setError('');
					api.briefSeen({ until: b.until }).catch(() => {}); // the next visit shows these again
				},
				(e) => on && setError(errorText(e))
			);
			return () => void (on = false);
		}, [])
	);
	if (!brief) return <ErrorText text={error} style={styles.error} />;
	const sections = (
		[
			['Waiting on you', brief.waiting],
			['Finished', brief.finished],
			['Sub-threads started', brief.spawned],
			['Settled', brief.settled]
		] as [string, BriefItem[]][]
	).filter(([, list]) => list.length);
	return (
		<Card style={styles.card} accessibilityLabel="Brief">
			<View style={styles.head}>
				<Text kind="heading" accessibilityRole="header">
					Since your last visit
				</Text>
				<Text kind="sub" tone="muted">
					{sections.length ? since(brief.since) : `${since(brief.since)} · nothing new`}
				</Text>
			</View>
			{sections.map(([title, list]) => (
				<View key={title}>
					<Shelf title={title} count={list.length} open={open === title} onToggle={() => setOpen(open === title ? '' : title)} />
					{open === title &&
						(all.includes(title) ? list : list.slice(0, shown)).map((i) => (
							<ListRow
								key={i.threadId}
								title={
									<Text kind="sub" weight="600" oneLine>
										{i.ownerId !== me?.id && (
											<Text kind="sub" tone="muted">
												{name(i.ownerId)}{'  '}
											</Text>
										)}
										{i.title || 'Untitled thread'}
									</Text>
								}
								subtitle={i.text}
								trailing={ago(i.time, now)}
								onPress={() => router.push(`/t/${i.threadId}`)}
							/>
						))}
					{open === title && list.length > shown && !all.includes(title) && <Button title={`${list.length - shown} more`} look="plain" tone="muted" small onPress={() => setAll([...all, title])} style={styles.more} />}
				</View>
			))}
		</Card>
	);
}

const styles = StyleSheet.create({
	card: { marginHorizontal: gutter, marginTop: space.s, padding: 0, paddingBottom: space.s, gap: 0, overflow: 'hidden' },
	head: { paddingHorizontal: gutter, paddingTop: space.m, paddingBottom: space.xs, gap: 2 },
	error: { paddingHorizontal: gutter, paddingTop: space.s },
	more: { alignSelf: 'flex-start', paddingHorizontal: gutter }
});
