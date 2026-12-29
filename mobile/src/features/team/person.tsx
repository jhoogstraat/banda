import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { api } from '@/api/client';
import { inbox, usePeople } from '@/state/inbox';
import { openTab } from '@/state/links';
import { useStore } from '@/state/store';
import { team, useTeam } from '@/state/team';
import { useLoad } from '@/state/use-load';
import { boardGroup, titleOf, type BoardGroups } from '@web/projects.ts';
import { Alone, Avatar, Button, color, Column, Empty, ErrorText, gutter, LoadState, Page, Row, space, Tap, Text } from '@/ui';
import { BoardGroup } from './board-row';

/** A person: who they are, whether they're here, and their threads grouped as on the board, with the settled and old ones folded. */
export function PersonScreen() {
	const { id } = useLocalSearchParams<{ id: string }>();
	useTeam();
	const board = useStore(team, (s) => s.board);
	const now = useStore(inbox, (s) => s.now);
	const { users, me, name } = usePeople();
	const { data, error } = useLoad(() => api.listThreads({ ownerId: id }), [id]);

	const mine = id === me?.id;
	const user = users.find((u) => u.id === id) ?? (mine ? me : undefined);
	const g: BoardGroups = { needs: [], working: [], done: [], older: [] };
	for (const t of board ?? []) if (t.ownerId === id) g[boardGroup(t, now)].push(t);
	const live = new Set(board?.map((t) => t.id));
	const rest = board ? (data?.threads ?? []).filter((t) => !live.has(t.id)) : [];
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
			<Page style={styles.page}>
				<Row gap={space.l} style={styles.head}>
					<Avatar name={name(id)} size={64} />
					<Column gap={2} fill>
						<Text kind="title">{name(id)}</Text>
						<Text kind="sub" tone="muted" selectable>
							{user?.email}
						</Text>
						{here && (
							<Tap href={`/t/${here.id}`} label={`Here now in ${titleOf(here)}`}>
								<Row gap={6} top>
									<View style={styles.dot} />
									<Text kind="sub" numberOfLines={2} fill>
										Here now in <Text kind="sub" style={styles.link}>{titleOf(here)}</Text>
									</Text>
								</Row>
							</Tap>
						)}
					</Column>
				</Row>
				{mine && <Button title="Settings" icon="gearshape" small style={styles.settings} onPress={() => openTab('/settings')} />}
				{!board && <LoadState />}
				<BoardGroup name={mine ? 'Needs you' : 'Needs them'} list={g.needs} now={now} />
				<BoardGroup name="Working" list={g.working} now={now} />
				<BoardGroup name="Done recently" list={g.done} now={now} />
				<BoardGroup name="Paused earlier" list={g.older} now={now} folded />
				<BoardGroup name="Settled or older" list={rest} now={now} folded />
				{error ? (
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
			</Page>
		</>
	);
}

const styles = StyleSheet.create({
	page: { gap: space.s },
	head: { paddingHorizontal: gutter, paddingTop: space.s },
	dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: color.success },
	link: { textDecorationLine: 'underline', textDecorationColor: color.mutedFg },
	settings: { alignSelf: 'flex-start', marginHorizontal: gutter },
	pad: { paddingHorizontal: gutter }
});
