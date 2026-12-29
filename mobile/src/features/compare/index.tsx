import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Code, ConnectError } from '@connectrpc/connect';
import { api, errorText } from '@/api/client';
import { inbox, usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { keepOpen } from '@/state/stream';
import { parseDiff } from '@web/diff.ts';
import { ago, usd } from '@web/format.ts';
import { Status, type RaceEntry, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { raceTitle } from '@web/inbox.ts';
import { diffStats, differences, isPicked, judgePrompt, seconds, tryLabels } from '@web/race.ts';
import { Alone, Button, ButtonRow, Card, Chip, choose, color, Empty, ErrorText, gutter, haptic, Icon, LoadState, Markdown, Row, SectionTitle, Separator, Shelf, space, StatusDot, StatusMark, Text } from '@/ui';
import { useHere } from '@/ui/use-submit';

/** The tries of a race (?race=) or any threads (?ids=a,b) against each other; without either, the recent races. */
export function CompareScreen() {
	const { race = '', ids = '' } = useLocalSearchParams<{ race?: string; ids?: string }>();
	return race || ids ? <Tries key={race + ids} raceId={race} threadIds={ids.split(',').filter(Boolean)} /> : <Races />;
}

function Races() {
	const [races, setRaces] = useState<Thread[][]>();
	const [error, setError] = useState('');
	const { me, name } = usePeople();
	const now = useStore(inbox, (s) => s.now);
	const load = useCallback(() => {
		api.raceList({}).then(
			({ threads }) => {
				const by = new Map<string, Thread[]>();
				for (const t of threads) by.set(t.raceId, [...(by.get(t.raceId) ?? []), t]);
				setRaces([...by.values()]);
				setError('');
			},
			(e) => setError(errorText(e))
		);
	}, []);
	useFocusEffect(load);
	if (!races) return <Alone><LoadState error={error} retry={load} /></Alone>;
	if (!races.length)
		return (
			<Alone>
				<Empty icon="flag.checkered" title="No races yet" text="Start one prompt as several threads and compare what each makes of it: “tries” on the new-thread page.">
					<Button title="New thread" onPress={() => router.push('/new')} />
				</Empty>
			</Alone>
		);
	const list = (title: string, races: Thread[][]) =>
		races.length > 0 && (
			<View>
				<SectionTitle title={title} />
				{races.map((r, i) => (
					<View key={r[0].raceId}>
						{i > 0 && <Separator />}
						<Row
							title={raceTitle(r[0])}
							subtitle={[`${r.length} tries`, r[0].ownerId !== me?.id && name(r[0].ownerId), ago(r[0].createdAt, now)].filter(Boolean).join(' · ')}
							trailing={
								<View style={styles.dots}>
									{r.map((t) => (
										<StatusDot key={t.id} status={t.status} />
									))}
								</View>
							}
							chevron
							onPress={() => router.push(`/compare?race=${r[0].raceId}`)}
						/>
					</View>
				))}
			</View>
		);
	return (
		<>
			<Stack.Screen options={{ title: 'Races' }} />
			<ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
				{list('Your races', races.filter((r) => r[0].ownerId === me?.id))}
				{list('Teammates’ races', races.filter((r) => r[0].ownerId !== me?.id))}
			</ScrollView>
		</>
	);
}

function Tries({ raceId, threadIds }: { raceId: string; threadIds: string[] }) {
	const [entries, setEntries] = useState<RaceEntry[]>([]);
	// The agent's reply as it streams, by thread.
	const [streaming, setStreaming] = useState<Record<string, string>>({});
	const [missing, setMissing] = useState(false);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState('');
	const [open, setOpen] = useState(true);
	const here = useHere();
	const { me } = usePeople();

	const asked = threadIds.join(',');
	const load = useCallback(
		() =>
			api.raceCompare({ raceId, threadIds: asked.split(',').filter(Boolean) }).then(
				(r) => (setEntries(r.entries), setError('')),
				(e) => (ConnectError.from(e).code === Code.NotFound ? setMissing(true) : setError(errorText(e)))
			),
		[raceId, asked]
	);
	useEffect(() => void load(), [load]);

	// Live: one watch per try. What changes a card reloads just that try.
	const watched = entries.map((e) => e.thread!.id).join(',');
	useEffect(() => {
		const ctrl = new AbortController();
		for (const id of watched.split(',').filter(Boolean)) {
			let seq = 0n;
			let timer: ReturnType<typeof setTimeout>;
			const refresh = () => {
				clearTimeout(timer);
				timer = setTimeout(async () => {
					try {
						const [e] = (await api.raceCompare({ threadIds: [id] })).entries;
						if (e && !ctrl.signal.aborted) setEntries((all) => all.map((x) => (x.thread!.id === id ? e : x)));
					} catch {} // the next change asks again
				}, 250);
			};
			keepOpen(ctrl.signal, async (signal) => {
				setStreaming((s) => ({ ...s, [id]: '' })); // deltas aren't replayed: drop a half-finished text
				for await (const { event } of api.watchThread({ threadId: id, afterSeq: seq, tail: 1 }, { signal })) {
					if (!event) continue;
					if (event.seq) seq = event.seq;
					const k = event.kind;
					if (k.case === 'agentTextDelta') setStreaming((s) => ({ ...s, [id]: (s[id] ?? '') + k.value.text }));
					if (k.case === 'agentText') setStreaming((s) => ({ ...s, [id]: '' }));
					if (['agentText', 'turnEnded', 'diffChanged', 'statusChanged', 'agentSettings', 'forkNote'].includes(k.case!)) refresh();
				}
			});
			ctrl.signal.addEventListener('abort', () => clearTimeout(timer));
		}
		return () => ctrl.abort();
	}, [watched]);

	async function run(what: string, call: () => Promise<unknown>) {
		setBusy(what);
		setError('');
		try {
			await call();
			haptic.done();
		} catch (e) {
			haptic.failed();
			setError(errorText(e));
		} finally {
			setBusy('');
		}
	}

	if (missing)
		return (
			<Alone>
				<Empty icon="flag.checkered" title="No such race" text="Nothing to compare: no tries match this link.">
					<Button title="Recent races" onPress={() => router.replace('/compare')} />
				</Empty>
			</Alone>
		);
	if (!entries.length) return <Alone><LoadState error={error} retry={load} /></Alone>;

	const task = raceTitle(entries[0].thread!);
	const labels = tryLabels(entries).map((l, i) => (l.endsWith(`#${i + 1}`) ? l : `${l} #${i + 1}`)); // what differs names them by number
	const files = entries.map((e) => parseDiff(e.thread!.diff));
	const differs = differences(files);
	const judge = () =>
		run('judge', async () => {
			const base = entries.find((e) => isPicked(e, entries)) ?? entries[0];
			const { threads } = await api.createThreads({ parentId: base.thread!.id, prompt: judgePrompt(entries, task) });
			if (here()) router.push(`/t/${threads[0].id}`);
		});

	return (
		<>
			<Stack.Screen options={{ title: `${entries.length} tries` }} />
			<ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
				<View style={styles.head}>
					<Text kind="title">{task}</Text>
					{entries.length > 1 && <Button title="Ask an agent to judge" icon="hammer" small busy={busy === 'judge'} onPress={judge} style={styles.judge} />}
					<ErrorText text={error} />
				</View>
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
						busy={busy === e.thread!.id}
						pick={() => run(e.thread!.id, () => api.racePick({ threadId: e.thread!.id }).then(load))}
					/>
				))}
			</ScrollView>
		</>
	);
}

/** One changed file: which tries changed it, by how much, and whether they agree. A tap opens it in one of them. */
function Differs({ d, labels, ids }: { d: ReturnType<typeof differences>[number]; labels: string[]; ids: string[] }) {
	const slash = d.path.lastIndexOf('/') + 1;
	const changed = d.per.flatMap((f, i) => (f ? [{ title: labels[i], run: () => router.push({ pathname: '/t/[id]/diff', params: { id: ids[i], file: d.path } }) }] : []));
	return (
		<Pressable onPress={() => (changed.length > 1 ? choose(changed, d.path) : changed[0]?.run())} style={({ pressed }) => [styles.file, pressed && { backgroundColor: color.pressed }]} accessibilityRole="button" accessibilityHint="Opens the file’s changes" accessibilityLabel={`${d.path}, ${d.kind}. ${d.per.map((f, i) => `${labels[i]}: ${f ? `${f.add} added, ${f.del} removed` : 'not changed'}`).join('. ')}`}>
			<View style={styles.line}>
				<Text kind="code" numberOfLines={1} ellipsizeMode="head" style={styles.grow}>
					<Text kind="code" tone="muted">
						{d.path.slice(0, slash)}
					</Text>
					{d.path.slice(slash)}
				</Text>
				<Text kind="foot" tone={d.kind === 'Same' ? 'muted' : 'warning'} weight={d.kind === 'Same' ? undefined : '600'}>
					{d.kind}
				</Text>
			</View>
			<View style={styles.counts}>
				{d.per.map((f, i) => (
					<Text key={i} kind="caption" tone="muted" style={styles.numbers}>
						#{i + 1}{' '}
						{f ? (
							<>
								<Text kind="caption" style={{ color: color.diffAddFg }}>
									+{f.add}
								</Text>{' '}
								<Text kind="caption" style={{ color: color.diffDelFg }}>
									−{f.del}
								</Text>
							</>
						) : (
							'—'
						)}
					</Text>
				))}
			</View>
		</Pressable>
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
			<View style={styles.line}>
				<Text kind="heading" numberOfLines={2} style={styles.grow}>
					{label}
				</Text>
				{picked ? <Chip label="Picked" icon="trophy.fill" tone="success" /> : t.settled ? <Chip label="Settled" tone="muted" /> : <StatusMark status={t.status} />}
			</View>
			<Text kind="sub" tone="muted" style={styles.numbers}>
				{e.turns} {e.turns === 1 ? 'turn' : 'turns'} · {usd(e.costUsd)} · {seconds(e.durationMs)}
				{t.repoUrl ? (
					<>
						{' '}· {s.files} {s.files === 1 ? 'file' : 'files'}{' '}
						<Text kind="sub" style={{ color: color.diffAddFg }}>
							+{s.add}
						</Text>{' '}
						<Text kind="sub" style={{ color: color.diffDelFg }}>
							−{s.del}
						</Text>
					</>
				) : null}
			</Text>
			{reply ? (
				<View>
					<View style={!all && long && styles.clamp}>
						<Markdown text={reply} />
					</View>
					{long && <Button title={all ? 'Show less' : 'Show all'} look="plain" tone="muted" small onPress={() => setAll(!all)} style={styles.more} />}
				</View>
			) : running ? (
				<Text kind="sub" tone="muted">
					Working on it…
				</Text>
			) : null}
			<ButtonRow>
				<Button title="Open" small onPress={() => router.push(`/t/${t.id}`)} />
				{t.repoUrl && s.files > 0 && <Button title="Changes" icon="plus.forwardslash.minus" small onPress={() => router.push(`/t/${t.id}/diff`)} />}
				{mine && !picked && !t.settled && <Button title="Pick this one" icon="trophy" small look="filled" busy={busy} onPress={pick} />}
			</ButtonRow>
			{!t.repoUrl && (
				<View style={styles.line}>
					<Icon name="info.circle" size={13} tone="muted" />
					<Text kind="foot" tone="muted" style={styles.grow}>
						No repository, so no diff: open the try to read its work.
					</Text>
				</View>
			)}
		</Card>
	);
}

const styles = StyleSheet.create({
	page: { paddingBottom: space.xxl, gap: space.m },
	head: { paddingHorizontal: gutter, gap: space.m, paddingTop: space.s },
	judge: { alignSelf: 'flex-start' },
	dots: { flexDirection: 'row', gap: space.xs },
	file: { paddingHorizontal: gutter, paddingVertical: 6, gap: 2 },
	counts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.m },
	numbers: { fontVariant: ['tabular-nums'] },
	line: { flexDirection: 'row', alignItems: 'center', gap: space.s },
	grow: { flex: 1 },
	card: { marginHorizontal: gutter },
	clamp: { maxHeight: 96, overflow: 'hidden' },
	more: { alignSelf: 'flex-start', paddingHorizontal: 0 }
});
