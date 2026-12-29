import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { inbox, usePeople } from '@/state/inbox';
import { prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import { team, useTeam } from '@/state/team';
import { boardCounts, boardPeople, projectOf } from '@web/projects.ts';
import { Avatar, gutter, haptic, Icon, IconButton, LoadState, ListRow, Shelf, space, Text } from '@/ui';
import { projectMenu } from '@/ui/project-menu';
import { BoardGroup } from './board-row';
import { Brief } from './brief';

export { PersonScreen } from './person';

/** Everyone's recent, unsettled threads by person, live, under what happened since my last visit. */
export function TeamScreen() {
	useTeam();
	const { board, offline } = useStore(team, (s) => s);
	const now = useStore(inbox, (s) => s.now);
	const project = useStore(prefs, (s) => s.project);
	const { users, me, name } = usePeople();
	const [open, setOpen] = useState<Record<string, boolean>>({});
	const [quiet, setQuiet] = useState(false);
	const mine = me?.id ?? '';
	const people = boardPeople((board ?? []).filter((t) => !project || projectOf(t) === project), users, mine, now);
	const projects = [...new Set((board ?? []).map(projectOf))];

	return (
		<>
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button icon="flag.checkered" accessibilityLabel="Races" onPress={() => router.push('/compare')} />
				{projectMenu(project, projects)}
			</Stack.Toolbar>
			<ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
				{offline && board && (
					<Text kind="foot" tone="muted" style={styles.pad}>
						Reconnecting…
					</Text>
				)}
				<Brief now={now} />
				{!board && <LoadState />}
				{board &&
					people
						.filter((p) => quiet || !p.quiet)
						.map((p) => {
							const unfolded = open[p.id] ?? p.id === mine;
							const who = p.id === mine ? 'You' : name(p.id);
							const none = !p.needs.length && !p.working.length && !p.done.length && !p.older.length;
							return (
								<View key={p.id} style={styles.person}>
									<ListRow
										title={<Text kind="heading">{who}</Text>}
										subtitle={boardCounts(p) || undefined}
										leading={<Avatar name={name(p.id)} size={36} />}
										trailing={
											<>
												<IconButton icon="person.crop.circle" label={`${who}: page`} tone="muted" onPress={() => router.push(`/u/${encodeURIComponent(p.id)}`)} />
												<Icon name={unfolded ? 'chevron.down' : 'chevron.right'} size={13} tone="muted" weight="semibold" />
											</>
										}
										accessibilityLabel={[who, boardCounts(p)].filter(Boolean).join(', ')}
										onPress={() => (haptic.pick(), setOpen({ ...open, [p.id]: !unfolded }))}
									/>
									{unfolded && (
										<>
											<BoardGroup name={p.id === mine ? 'Needs you' : 'Needs them'} list={p.needs} now={now} />
											<BoardGroup name="Working" list={p.working} now={now} />
											<BoardGroup name="Done recently" list={p.done} now={now} max={3} />
											<BoardGroup name="Paused earlier" list={p.older} now={now} folded />
											{none && (
												<Text kind="sub" tone="muted" style={styles.pad}>
													Nothing this week.
												</Text>
											)}
										</>
									)}
								</View>
							);
						})}
				{board && people.some((p) => p.quiet) && <Shelf title="Quiet this week" count={people.filter((p) => p.quiet).length} open={quiet} onToggle={() => setQuiet(!quiet)} />}
			</ScrollView>
		</>
	);
}

const styles = StyleSheet.create({
	page: { paddingBottom: space.xl, gap: space.s },
	person: { paddingTop: space.s },
	pad: { paddingHorizontal: gutter, paddingVertical: space.xs }
});
