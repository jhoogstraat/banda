import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Code, ConnectError } from '@connectrpc/connect';
import { api } from '@/api/client';
import { inbox, usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { keepOpen } from '@/state/stream';
import { useLoad } from '@/state/use-load';
import { parseDiff } from '@web/diff.ts';
import { ago, usd } from '@web/format.ts';
import { Status, type RaceEntry, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { raceTitle } from '@web/inbox.ts';
import { statusWords } from '@web/projects.ts';
import { diffStats, differences, isPicked, judgePrompt, races, seconds, tryLabels, watchTries } from '@web/race.ts';
import { Alone, Button, Card, Chip, choose, Column, Counts, Empty, ErrorText, gutter, ListRow, LoadState, Markdown, Note, Page, Row, SectionTitle, Separator, Shelf, space, StatusDot, Tap, Text, useCall } from '@/ui';

/** The tries of a race (?race=) or any threads (?ids=a,b) against each other; without either, the recent races. */
export function CompareScreen() {
	const { race = '', ids = '' } = useLocalSearchParams<{ race?: string; ids?: string }>();
	return race || ids ? <Tries key={race + ids} raceId={race} threadIds={ids.split(',').filter(Boolean)} /> : <Races />;
}

function Races() {
	const { data: all, error, reload } = useLoad(async () => races((await api.listThreads({ races: true })).threads), []);
	const { me, name } = usePeople();
	const now = useStore(inbox, (s) => s.now);
	if (!all) return <Alone><LoadState error={error} retry={reload} /></Alone>;
	if (!all.length)
		return (
			<Alone>
				<Empty icon="flag.checkered" title="No races yet" text="Start one prompt as several threads and compare what each makes of it: “tries” on the new-thread page.">
					<Button title="New thread" onPress={() => router.push('/new')} />
				</Empty>
			</Alone>
		);
	const list = (title: string, some: Thread[][]) =>
		some.length > 0 && (
			<View>
				<SectionTitle title={title} />
				{some.map((r, i) => (
					<View key={r[0].raceId}>
						{i > 0 && <Separator />}
						<ListRow
							title={raceTitle(r[0])}
							subtitle={[`${r.length} tries`, r[0].ownerId !== me?.id && name(r[0].ownerId), ago(r[0].createdAt, now)].filter(Boolean).join(' · ')}
							trailing={
								<Row gap={space.xs}>
									{r.map((t) => (
										<StatusDot key={t.id} status={t.status} />
									))}
								</Row>
							}
							chevron
							href={`/compare?race=${r[0].raceId}`}
						/>
					</View>
				))}
			</View>
		);
	return (
		<>
			<Stack.Screen options={{ title: 'Races' }} />
			<Page style={styles.page}>
				{list('Your races', all.filter((r) => r[0].ownerId === me?.id))}
				{list('Teammates’ races', all.filter((r) => r[0].ownerId !== me?.id))}
			</Page>
		</>
	);
}

function Tries({ raceId, threadIds }: { raceId: string; threadIds: string[] }) {
	const asked = threadIds.join(',');
	const { data: entries, error: loadError, reload, set } = useLoad(
		(signal) =>
			api.raceCompare({ raceId, threadIds }, { signal }).then(
				(r) => r.entries,
				(e) => {
					if (ConnectError.from(e).code === Code.NotFound) return [];
					throw e;
				}
			),
		[raceId, asked]
	);
	// The agent's reply as it streams, by thread.
	const [streaming, setStreaming] = useState<Record<string, string>>({});
	const { running, error, run } = useCall(reload);
	const [open, setOpen] = useState(true);
	const { me } = usePeople();

	const watched = entries?.map((e) => e.thread!.id).join(',');
	useEffect(() => {
		if (watched) return watchTries(watched.split(','), { api, open: keepOpen, writing: setStreaming, changed: (e) => set((all) => all?.map((x) => (x.thread!.id === e.thread!.id ? e : x))) });
	}, [watched, set]);

	if (!entries) return <Alone><LoadState error={loadError} retry={reload} /></Alone>;
	if (!entries.length)
		return (
			<Alone>
				<Empty icon="flag.checkered" title="No such race" text="Nothing to compare: no tries match this link.">
					<Button title="Recent races" onPress={() => router.replace('/compare')} />
				</Empty>
			</Alone>
		);

	const task = raceTitle(entries[0].thread!);
	const labels = tryLabels(entries).map((l, i) => (l.endsWith(`#${i + 1}`) ? l : `${l} #${i + 1}`)); // what differs names them by number
	const files = entries.map((e) => parseDiff(e.diff));
	const differs = differences(files);
	const judge = () =>
		run(
			() => {
				const base = entries.find((e) => isPicked(e, entries)) ?? entries[0];
				return api.createThreads({ parentId: base.thread!.id, prompt: judgePrompt(entries, task) });
			},
			{ key: 'judge', then: ({ threads }) => router.push(`/t/${threads[0].id}`) }
		);

	return (
		<>
			<Stack.Screen options={{ title: `Compare ${entries.length} tries` }} />
			<Page style={styles.page}>
				<Column gap={space.m} style={styles.head}>
					<Text kind="title">{task}</Text>
					{entries.length > 1 && <Button title="Ask an agent to judge" icon="hammer" small busy={running === 'judge'} onPress={judge} style={styles.judge} />}
					<ErrorText text={error || loadError} />
				</Column>
				{differs.length > 0 && (
					<View accessibilityLabel="What differs">
						<Shelf title="What differs" count={differs.length} open={open} onToggle={() => setOpen(!open)} />
						{open && differs.map((d) => <Differs key={d.path} d={d} labels={labels} ids={entries.map((e) => e.thread!.id)} />)}
					</View>
				)}
				{entries.map((e, i) => (
					<Try
						key={e.thread!.id}
						entry={e}
						label={labels[i]}
						stats={diffStats(files[i])}
						reply={streaming[e.thread!.id] || e.reply}
						picked={isPicked(e, entries)}
						mine={e.thread!.ownerId === me?.id}
						busy={running === e.thread!.id}
						pick={() => run(() => api.racePick({ threadId: e.thread!.id }), { key: e.thread!.id })}
					/>
				))}
			</Page>
		</>
	);
}

/** One changed file: which tries changed it, by how much, and whether they agree. A tap opens it in one of them. */
function Differs({ d, labels, ids }: { d: ReturnType<typeof differences>[number]; labels: string[]; ids: string[] }) {
	const slash = d.path.lastIndexOf('/') + 1;
	const changed = d.per.flatMap((f, i) => (f ? [{ title: labels[i], run: () => router.push({ pathname: '/t/[id]/diff', params: { id: ids[i], file: d.path } }) }] : []));
	const said = d.per.map((f, i) => `${labels[i]}: ${f ? `${f.add} added, ${f.del} removed` : 'not changed'}`).join('. ');
	return (
		<Tap fills label={`${d.path}, ${d.kind}. ${said}`} hint="Opens the file’s changes" onPress={() => (changed.length > 1 ? choose(changed, d.path) : changed[0]?.run())}>
			<Column gap={2} style={styles.file}>
				<Row>
					<Text kind="code" numberOfLines={1} ellipsizeMode="head" fill>
						<Text kind="code" tone="muted">
							{d.path.slice(0, slash)}
						</Text>
						{d.path.slice(slash)}
					</Text>
					<Text kind="foot" tone={d.kind === 'Same' ? 'muted' : 'warning'} weight={d.kind === 'Same' ? undefined : '600'}>
						{d.kind}
					</Text>
				</Row>
				<Row gap={space.m} wrap>
					{d.per.map((f, i) => (
						<Text key={i} kind="caption" tone="muted" digits>
							#{i + 1} {f ? <Counts add={f.add} del={f.del} kind="caption" /> : '—'}
						</Text>
					))}
				</Row>
			</Column>
		</Tap>
	);
}

type TryProps = { entry: RaceEntry; label: string; stats: ReturnType<typeof diffStats>; reply: string; picked: boolean; mine: boolean; busy: boolean; pick: () => void };

function Try({ entry: e, label, stats: s, reply, picked, mine, busy, pick }: TryProps) {
	const [all, setAll] = useState(false);
	const t = e.thread!;
	const running = t.status === Status.STARTING || t.status === Status.WORKING;
	const long = reply.length > 280 || reply.split('\n').length > 4;
	return (
		<Card style={styles.card} accessibilityLabel={label}>
			<Row>
				<Text kind="heading" numberOfLines={2} fill>
					{label}
				</Text>
				{picked ? <Chip label="Picked" icon="trophy.fill" selected /> : t.settled ? <Chip label="Settled" tone="muted" /> : <><StatusDot status={t.status} /><Text kind="sub" tone={t.status === Status.ERRORED ? 'destructive' : 'muted'}>{statusWords[t.status]}</Text></>}
			</Row>
			<Text kind="sub" tone="muted" digits>
				{e.turns} {e.turns === 1 ? 'turn' : 'turns'} · {usd(e.costUsd)} · {seconds(e.durationMs)}
				{!!t.repoUrl && (
					<>
						{' '}· {s.files} {s.files === 1 ? 'file' : 'files'} <Counts add={s.add} del={s.del} kind="sub" />
					</>
				)}
			</Text>
			{reply ? (
				<View>
					<View style={!all && long && styles.clamp}>
						<Markdown text={reply} />
					</View>
					{long && <Button title={all ? 'Show less' : 'Show all'} look="plain" tone="muted" small onPress={() => setAll(!all)} style={styles.more} />}
				</View>
			) : (
				running && <Note text="Working on it…" />
			)}
			<Row wrap>
				<Button title="Open" small onPress={() => router.push(`/t/${t.id}`)} />
				{!!t.repoUrl && s.files > 0 && <Button title="Diff" icon="plus.forwardslash.minus" small onPress={() => router.push(`/t/${t.id}/diff`)} />}
				{mine && !picked && !t.settled && <Button title="Pick this one" icon="trophy" small look="filled" busy={busy} onPress={pick} />}
			</Row>
			{!t.repoUrl && <Note icon="info.circle" text="No repository, so no diff: open the try to read its work." />}
		</Card>
	);
}

const styles = StyleSheet.create({
	page: { gap: space.m },
	head: { paddingHorizontal: gutter, paddingTop: space.s },
	judge: { alignSelf: 'flex-start' },
	file: { paddingHorizontal: gutter, paddingVertical: space.s },
	card: { marginHorizontal: gutter },
	clamp: { maxHeight: 96, overflow: 'hidden' },
	more: { alignSelf: 'flex-start', paddingHorizontal: 0 }
});
