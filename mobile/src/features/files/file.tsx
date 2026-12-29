import { memo, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReadFileResponse, Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import { useThread, type OpenThread } from '@/state/thread';
import { Button, color, Empty, gutter as edge, haptic, languageOf, Note, space, Text, type } from '@/ui';
import { CodeLine, codeLines, Sideways, useCodeSize, type Lines } from '@/ui/code-lines';
import { EnvironmentState } from '@/ui/environment';
import { ThreadGate } from '@/ui/thread-gate';
import { versionOf } from './list';

/** One file of the checkout: `?path=`, and `&line=` to open it there. */
export function FileScreen() {
	const { id, path = '' } = useLocalSearchParams<{ id: string; path?: string }>();
	const open = useThread(id);
	if (!path)
		return (
			<Centered>
				<Empty icon="questionmark.folder" title="No file" text="The link doesn’t say which one.">
					<Button title="Show files" onPress={() => router.replace({ pathname: '/t/[id]/files', params: { id } })} />
				</Empty>
			</Centered>
		);
	return (
		<>
			<Stack.Screen options={{ title: path.slice(path.lastIndexOf('/') + 1) }} />
			<ThreadGate open={open}>{(thread) => <Loaded key={path} open={open} thread={thread} path={path} />}</ThreadGate>
		</>
	);
}

function Loaded({ open, thread, path }: { open: OpenThread; thread: Thread; path: string }) {
	const { line } = useLocalSearchParams<{ line?: string }>();
	const threadId = thread.id;
	const version = versionOf(thread);
	const wrap = useStore(prefs, (p) => p.wrap);
	const [file, setFile] = useState<ReadFileResponse>();
	const [error, setError] = useState('');
	const [tries, setTries] = useState(0);
	useEffect(() => {
		const ctrl = new AbortController();
		api.readFile({ threadId, path }, { signal: ctrl.signal }).then(
			(res) => {
				setFile(res);
				setError('');
			},
			(e) => {
				if (!ctrl.signal.aborted) setError(errorText(e));
			}
		);
		return () => ctrl.abort();
	}, [threadId, path, version, tries]);

	return (
		<>
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More" title={path}>
					<Stack.Toolbar.MenuAction icon="doc.on.doc" disabled={!file?.content} onPress={() => copy(file?.content ?? '')}>
						Copy content
					</Stack.Toolbar.MenuAction>
					<Stack.Toolbar.MenuAction icon="link" onPress={() => copy(path)}>
						Copy path
					</Stack.Toolbar.MenuAction>
					<Stack.Toolbar.MenuAction icon="text.append" isOn={wrap} onPress={() => prefs.set({ wrap: !wrap })}>
						Wrap lines
					</Stack.Toolbar.MenuAction>
				</Stack.Toolbar.Menu>
			</Stack.Toolbar>
			{error || !file ? (
				<EnvironmentState open={open} thread={thread} error={error && error[0].toUpperCase() + error.slice(1)} retry={() => setTries(tries + 1)} />
			) : file.binary ? (
				<Centered>
					<Empty icon="doc" title="Binary file, not shown." />
				</Centered>
			) : !file.content ? (
				<Centered>
					<Empty icon="doc" title="Empty file" />
				</Centered>
			) : (
				<Content key={line} path={path} file={file} line={line} />
			)}
		</>
	);
}

const copy = (text: string) => Clipboard.setStringAsync(text).then(haptic.done, haptic.failed);

const Centered = ({ children }: { children: React.ReactNode }) => <View style={[styles.page, { paddingTop: useHeaderHeight() }]}>{children}</View>;

function Content({ path, file, line }: { path: string; file: ReadFileResponse; line?: string }) {
	const marked = Number(line) - 1;
	const wrap = useStore(prefs, (p) => p.wrap);
	const list = useRef<LegendListRef>(null);
	const { width, line: height, char } = useCodeSize();
	const header = useHeaderHeight();
	const insets = useSafeAreaInsets();
	const texts = file.content.replace(/\n$/, '').split('\n');
	const lines = codeLines(texts, languageOf(path));
	const gutter = (Math.max(2, String(lines.count).length) + 1) * char + space.m;
	const wide = lines.columns * char + edge;
	const room = width - gutter;

	return (
		<View style={[styles.page, { paddingTop: header }]}>
			<Sideways limit={wrap ? 0 : Math.max(0, wide - room)}>
				<LegendList
					ref={list}
					data={texts}
					keyExtractor={(_, i) => String(i)}
					getFixedItemSize={() => (wrap ? undefined : height)}
					estimatedItemSize={height}
					extraData={`${wrap}:${height}`}
					initialScrollIndex={marked > 0 ? { index: Math.min(marked, lines.count - 1), viewPosition: 0.4 } : undefined}
					recycleItems
					renderItem={({ index }) => <Line lines={lines} i={index} wrap={wrap} gutter={gutter} wide={wide} room={room} height={height} marked={index === marked} />}
					ListHeaderComponent={/\.svg$/i.test(path) ? <Image source={`data:image/svg+xml;utf8,${encodeURIComponent(file.content)}`} style={styles.image} contentFit="contain" accessibilityLabel={path} /> : undefined}
					ListFooterComponent={file.truncated ? <Note text="Only the first 512 KiB are shown." icon="scissors" style={styles.cut} /> : undefined}
					contentContainerStyle={{ paddingBottom: insets.bottom }}
				/>
			</Sideways>
		</View>
	);
}

const Line = memo(function Line({ lines, i, wrap, gutter, wide, room, height, marked }: { lines: Lines; i: number; wrap: boolean; gutter: number; wide: number; room: number; height: number; marked: boolean }) {
	return (
		<View style={[styles.line, { minHeight: height }, marked && { backgroundColor: color.infoSoft }]}>
			<Text kind="code" tone={marked ? 'info' : 'muted'} maxFontSizeMultiplier={1.6} style={[styles.number, { width: gutter }]}>
				{i + 1}
			</Text>
			<CodeLine line={lines.at(i)} wrap={wrap} wide={wide} room={room} />
		</View>
	);
});

const styles = StyleSheet.create({
	page: { flex: 1, backgroundColor: color.bg },
	line: { flexDirection: 'row' },
	number: { ...type.code, textAlign: 'right', paddingRight: space.m, fontVariant: ['tabular-nums'] },
	image: { height: 220, margin: edge },
	cut: { padding: edge }
});
