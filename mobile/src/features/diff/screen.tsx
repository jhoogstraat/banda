import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { AnimatedLegendList } from '@legendapp/list/reanimated';
import type { LegendListRef } from '@legendapp/list/react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { locate, type DiffFile } from '@web/diff.ts';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { composeOf } from '@/state/compose';
import { prefs } from '@/state/prefs';
import { createStore, useStore } from '@/state/store';
import { useLoad } from '@/state/use-load';
import { useThread, type OpenThread } from '@/state/thread';
import { Button, color, Empty, Glass, gutter as edge, haptic, LoadState, Note, space, Text } from '@/ui';
import { Sideways, useCodeSize } from '@/ui/code-lines';
import { ThreadGate } from '@/ui/thread-gate';
import { FileHeader, gutterOf, linesOf, LineRow, NoteRow, unmarked, wideOf, type Marked } from './parts';
import { diffRows, range, readDiff, startsOpen, type Row } from './rows';

/** A branch's changes. `?file=` opens at a file, with `&line=` at its line there, or with `&old=1` at the base's. */
export function DiffScreen() {
	const { id } = useLocalSearchParams<{ id: string }>();
	const open = useThread(id);
	return <ThreadGate open={open}>{(thread) => <Diff open={open} thread={thread} />}</ThreadGate>;
}

function Diff({ open, thread }: { open: OpenThread; thread: Thread }) {
	const version = useStore(open.state, (s) => s.diff);
	const { data: diff, error: failed, reload } = useLoad((signal) => api.getDiff({ threadId: thread.id }, { signal }).then((r) => r.diff), [thread.id, version]);
	const { files, cut, error } = readDiff(diff ?? '');
	const none = thread.repoUrl && diff === undefined ? (
		<LoadState error={failed} retry={reload} />
	) : !thread.repoUrl ? (
		<Empty icon="folder" title="No repository" text="Without a repository there is no diff: the files are this thread’s work.">
			<Button title="Show files" onPress={() => router.replace({ pathname: '/t/[id]/files', params: { id: thread.id } })} />
		</Empty>
	) : error ? (
		<Empty icon="exclamationmark.triangle" title="The changes couldn’t be read" text={error} />
	) : !files.length ? (
		<Empty icon="plus.forwardslash.minus" title="No changes yet" />
	) : undefined;
	if (none) return <ScrollView contentInsetAdjustmentBehavior="automatic">{none}</ScrollView>;
	return <Files open={open} thread={thread} files={files} cut={cut} />;
}

function Files({ open, thread, files, cut }: { open: OpenThread; thread: Thread; files: DiffFile[]; cut: string }) {
	const { id } = thread;
	const compose = composeOf(id);
	const pending = useStore(compose, (c) => c.review);
	const posted = useStore(open.state, (s) => s.rows.flatMap(({ item: i }) => (i.kind === 'message' || i.kind === 'request' ? i.review.map((c) => ({ c, by: i.actor })) : [])).length);
	const [marks] = useState(() => createStore<Marked>(unmarked));
	const [folds, setFolds] = useState<Record<string, boolean>>({});
	const [target, setTarget] = useState<{ key: string; line: boolean }>();
	const wrap = useStore(prefs, (p) => p.wrap);
	const list = useRef<LegendListRef>(null);
	const { width, line: height, char } = useCodeSize();
	const insets = useSafeAreaInsets();
	const header = useHeaderHeight(); // the header floats over the page: file headers stick below it
	const [bar, setBar] = useState(0);

	// Read when their number changes: a posted comment never does.
	const notes = [
		...(posted ? open.state.get().rows.flatMap(({ item: i }) => (i.kind === 'message' || i.kind === 'request' ? i.review.map((c) => ({ c, by: i.actor })) : [])) : []),
		...pending.map((c, index) => ({ c, index }))
	];
	const rows = diffRows(files, folds, notes, thread.overlaps);
	const shown = files.filter((f) => folds[f.path] ?? startsOpen(f));
	const gutter = gutterOf(files, char);
	const limit = wrap ? 0 : Math.max(0, ...shown.map((f) => wideOf(linesOf(f), char) - (width - gutter)));

	const jump = (path: string, line?: number) => {
		setFolds((f) => ({ ...f, [path]: true }));
		setTarget({ key: line === undefined ? path : `${path}:${line}`, line: line !== undefined });
		if (line !== undefined) marks.set({ path, from: line, to: line });
	};
	useEffect(() => {
		if (!target) return;
		// After the list took the unfolded file's rows.
		const t = setTimeout(() => list.current?.scrollToKey({ key: target.key, animated: true, viewPosition: target.line ? 0.4 : 0 }), 50);
		return () => clearTimeout(t);
	}, [target]);

	const commenting = useRef(false);
	useFocusEffect(
		useCallback(() => {
			if (commenting.current) marks.set(unmarked); // back from the comment
			commenting.current = false;
		}, [marks])
	);

	const { file, line, old } = useLocalSearchParams<{ file?: string; line?: string; old?: string }>();
	const wanted = useRef('');
	useEffect(() => {
		const want = `${file}:${line}:${old}`;
		const f = files.find((f) => f.path === file);
		if (!f || wanted.current === want) return;
		wanted.current = want;
		const i = line ? f.lines.findIndex((l) => (old ? l.old : l.new) === Number(line)) : -1;
		jump(f.path, i < 0 ? undefined : i);
	});

	const comment = (f: DiffFile, a: number, b = a) => {
		const r = range(f.lines, a, b);
		if (!r) return marks.set(unmarked);
		haptic.pick();
		marks.set({ path: f.path, ...r });
		commenting.current = true;
		router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'comment', id, at: JSON.stringify({ path: f.path, ...locate(f.lines, r.from, r.to) }) } });
	};

	// Hold a line, then drag: the lines between are picked.
	const from = useRef<{ file: DiffFile; i: number; to: number }>(undefined);
	const lineAt = (y: number) => {
		const s = list.current?.getState();
		if (!s) return;
		for (let i = s.startBuffered; i <= s.endBuffered; i++) {
			const top = s.positionAtIndex(i) - s.scroll;
			const row = rows[i];
			if (y >= top && y < top + s.sizeAtIndex(i)) return row?.type === 'line' ? row : undefined;
		}
	};
	const hold = usePanGesture({
		activateAfterLongPress: 300,
		runOnJS: true,
		onActivate: (e) => {
			const row = lineAt(e.y);
			if (!row || !range(row.file.lines, row.i, row.i)) return;
			from.current = { file: row.file, i: row.i, to: row.i };
			marks.set({ path: row.file.path, from: row.i, to: row.i });
			haptic.tap();
		},
		onUpdate: (e) => {
			const row = lineAt(e.y);
			const f = from.current;
			if (!f || !row || row.file !== f.file || row.i === f.to) return;
			f.to = row.i;
			marks.set({ path: f.file.path, from: Math.min(f.i, f.to), to: Math.max(f.i, f.to) });
			haptic.pick();
		},
		onDeactivate: () => {
			const f = from.current;
			from.current = undefined;
			if (f) comment(f.file, f.i, f.to);
		}
	});

	const edit = (index: number) => router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'comment', id, index: String(index) } });
	const remove = (index: number) => compose.set({ review: pending.filter((_, i) => i !== index) });
	const fold = (f: DiffFile) => setFolds((x) => ({ ...x, [f.path]: !(x[f.path] ?? startsOpen(f)) }));
	const foldAll = (to: boolean) => setFolds(Object.fromEntries(files.map((f) => [f.path, to])));
	const tap = (f: DiffFile, i: number) => comment(f, i);
	const [add, del] = [files.reduce((n, f) => n + f.add, 0), files.reduce((n, f) => n + f.del, 0)];
	const count = `${files.length} file${files.length > 1 ? 's' : ''} changed`;

	const render = ({ item }: { item: Row }) =>
		item.type === 'file' ? (
			<FileHeader file={item.file} open={item.open} notes={item.notes} shared={item.shared} onPress={fold} />
		) : item.type === 'line' ? (
			<LineRow file={item.file} i={item.i} wrap={wrap} gutter={gutter} marks={marks} onPress={tap} />
		) : (
			<NoteRow note={item.note} onEdit={edit} onRemove={remove} />
		);

	return (
		<View style={[styles.page, { paddingTop: header }]}>
			<Stack.Screen options={{ headerTitle: () => <Title count={count} add={add} del={del} /> }} />
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Menu icon="list.bullet" title={count} accessibilityLabel="Go to a file">
					{files.map((f) => (
						<Stack.Toolbar.MenuAction key={f.path} subtitle={`+${f.add} −${f.del}`} onPress={() => jump(f.path)}>
							{f.path}
						</Stack.Toolbar.MenuAction>
					))}
				</Stack.Toolbar.Menu>
				<Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
					<Stack.Toolbar.MenuAction icon="text.append" isOn={wrap} onPress={() => prefs.set({ wrap: !wrap })}>
						Wrap lines
					</Stack.Toolbar.MenuAction>
					<Stack.Toolbar.MenuAction icon="rectangle.compress.vertical" disabled={!shown.length} onPress={() => foldAll(false)}>
						Fold all files
					</Stack.Toolbar.MenuAction>
					<Stack.Toolbar.MenuAction icon="rectangle.expand.vertical" disabled={shown.length === files.length} onPress={() => foldAll(true)}>
						Unfold all files
					</Stack.Toolbar.MenuAction>
				</Stack.Toolbar.Menu>
			</Stack.Toolbar>
			<Sideways limit={limit} also={hold}>
				<AnimatedLegendList
					ref={list}
					data={rows}
					keyExtractor={(r) => r.key}
					getItemType={(r) => r.type}
					// Without wrapping a line's height is known, so jumping far lands where it should.
					getFixedItemSize={(r) => (r.type === 'line' && !wrap ? height : undefined)}
					extraData={`${wrap}:${height}:${gutter}`}
					estimatedItemSize={height}
					stickyHeaderIndices={rows.flatMap((r, i) => (r.type === 'file' ? i : []))}
					recycleItems
					maintainVisibleContentPosition={{ data: true }} // the agent changes files while I read
					renderItem={render}
					contentContainerStyle={{ paddingBottom: insets.bottom + (pending.length ? bar + space.m : 0) }}
					ListFooterComponent={cut ? <Note text={`${cut[0].toUpperCase()}${cut.slice(1)}. The rest is in the thread’s files.`} icon="scissors" style={styles.cut} /> : undefined}
				/>
			</Sideways>
			{pending.length > 0 && (
				<Glass style={[styles.bar, { bottom: insets.bottom || space.m }]} onLayout={(e) => setBar(e.nativeEvent.layout.height)}>
					<Text kind="sub" weight="600" style={styles.grow}>
						{pending.length} pending comment{pending.length > 1 ? 's' : ''}
					</Text>
					<Button small look="filled" title="Send review" onPress={() => router.push({ pathname: '/t/[id]/[sheet]', params: { sheet: 'comment', id, review: '1' } })} />
				</Glass>
			)}
		</View>
	);
}

const Title = ({ count, add, del }: { count: string; add: number; del: number }) => (
	<View style={styles.title} accessible accessibilityRole="header" accessibilityLabel={`Changes, ${count}, ${add} added, ${del} removed`}>
		<Text kind="heading" maxFontSizeMultiplier={1.2}>Changes</Text>
		<Text kind="caption" tone="muted" maxFontSizeMultiplier={1.2}>
			+{add} · −{del}
		</Text>
	</View>
);

const styles = StyleSheet.create({
	page: { flex: 1, backgroundColor: color.bg },
	title: { alignItems: 'center' },
	cut: { padding: edge },
	bar: { position: 'absolute', left: space.m, right: space.m, flexDirection: 'row', alignItems: 'center', gap: space.m, paddingLeft: space.l, paddingRight: space.s, paddingVertical: space.s },
	grow: { flex: 1 }
});
