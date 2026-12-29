import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { api } from '@/api/client';
import { inbox, usePeople } from '@/state/inbox';
import { openTab } from '@/state/links';
import { useStore } from '@/state/store';
import { team, useTeam } from '@/state/team';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { boardGroup, type BoardGroups } from '@web/projects.ts';
import { Alone, Avatar, Button, color, Empty, ErrorText, gutter, LoadState, space, Text } from '@/ui';
import { BoardGroup } from './board-row';

/** A person: who they are, whether they're here, and their threads grouped as on the board, with the settled and old ones folded. */
export function PersonScreen() {
	const { id } = useLocalSearchParams<{ id: string }>();
	useTeam();
	const board = useStore(team, (s) => s.board);
	const now = useStore(inbox, (s) => s.now);
	const { users, me, name } = usePeople();
	const [all, setAll] = useState<Thread[]>([]);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let on = true;
		api.listThreads({ ownerId: id }).then(
			(r) => on && (setAll(r.threads), setFailed(false)),
			() => on && setFailed(true)
		);
		return () => void (on = false);
	}, [id]);

	const mine = id === me?.id;
	const user = users.find((u) => u.id === id) ?? (mine ? me : undefined);
	const g: BoardGroups = { needs: [], working: [], done: [], older: [] };
	for (const t of board ?? []) if (t.ownerId === id) g[boardGroup(t, now)].push(t);
	const live = new Set(board?.map((t) => t.id));
	const rest = board ? all.filter((t) => !live.has(t.id)) : [];
	// Presence is the board's: someone reading a thread that was quiet all week isn't seen.
	const here = board?.find((t) => t.presentUserIds.includes(id));

	if (me && !user)
		return (
			<Alone>
				<Empty icon="person.crop.circle.badge.questionmark" title="Person not found" text="Nobody on the team has this id, or the link is wrong." />
			</Alone>
		);
	return (
		<>
			<Stack.Screen options={{ title: mine ? 'You' : name(id) }} />
			<ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
				<View style={styles.head}>
					<Avatar name={name(id)} size={64} />
					<View style={styles.who}>
						<Text kind="title">{name(id)}</Text>
						<Text kind="sub" tone="muted" selectable>
							{user?.email}
						</Text>
						{here && (
							<Pressable style={styles.here} onPress={() => router.push(`/t/${here.id}`)} accessibilityRole="link" accessibilityLabel={`Here now in ${here.title || 'Untitled thread'}`}>
								<View style={styles.dot} />
								<Text kind="sub" numberOfLines={2} style={styles.grow}>
									Here now in <Text kind="sub" style={styles.link}>{here.title || 'Untitled thread'}</Text>
								</Text>
							</Pressable>
						)}
					</View>
				</View>
				{mine && <Button title="Settings" icon="gearshape" small style={styles.settings} onPress={() => openTab('/settings')} />}
				{!board && <LoadState />}
				<BoardGroup name={mine ? 'Needs you' : 'Needs them'} list={g.needs} now={now} />
				<BoardGroup name="Working" list={g.working} now={now} />
				<BoardGroup name="Done recently" list={g.done} now={now} />
				<BoardGroup name="Paused earlier" list={g.older} now={now} folded />
				<BoardGroup name="Settled or older" list={rest} now={now} folded />
				{failed ? (
					<ErrorText text="Couldn’t load the older threads." style={styles.pad} />
				) : (
					board &&
					!rest.length &&
					!Object.values(g).some((l) => l.length) && (
						<Text kind="sub" tone="muted" style={styles.pad}>
							No threads yet.
						</Text>
					)
				)}
			</ScrollView>
		</>
	);
}

const styles = StyleSheet.create({
	page: { paddingBottom: space.xl, gap: space.s },
	head: { flexDirection: 'row', alignItems: 'center', gap: space.l, paddingHorizontal: gutter, paddingTop: space.s },
	who: { flex: 1, gap: 2 },
	here: { flexDirection: 'row', gap: 6 },
	dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: color.success },
	grow: { flex: 1 },
	link: { textDecorationLine: 'underline', textDecorationColor: color.mutedFg },
	settings: { alignSelf: 'flex-start', marginHorizontal: gutter },
	pad: { paddingHorizontal: gutter }
});
