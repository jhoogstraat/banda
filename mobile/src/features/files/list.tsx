import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LegendList } from '@legendapp/list/react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { useThread, type OpenThread } from '@/state/thread';
import { color, Empty, gutter, Icon, Row, space, Text } from '@/ui';
import { EnvironmentState } from '@/ui/environment';
import { ThreadGate } from '@/ui/thread-gate';
import { entries, search, type Entry } from './tree';

/** The checkout's files: folders that unfold in place, or with a search every file it finds. */
export function FilesScreen() {
	const { id } = useLocalSearchParams<{ id: string }>();
	const open = useThread(id);
	return <ThreadGate open={open}>{(thread) => <Files open={open} thread={thread} />}</ThreadGate>;
}

/** Changes whenever the files may have: with the diff, and as the environment comes and goes. */
export const versionOf = (t: Thread) => `${t.status}:${t.diff}`;

function Files({ open, thread }: { open: OpenThread; thread: Thread }) {
	const threadId = thread.id;
	const version = versionOf(thread);
	const [files, setFiles] = useState<{ paths: string[]; truncated: boolean }>();
	const [error, setError] = useState('');
	const [text, setText] = useState('');
	const [folders, setFolders] = useState<Record<string, boolean>>({});
	const [tries, setTries] = useState(0);

	useEffect(() => {
		const ctrl = new AbortController();
		api.listFiles({ threadId }, { signal: ctrl.signal }).then(
			({ paths, truncated }) => {
				setFiles({ paths, truncated });
				setError('');
			},
			(e) => {
				if (!ctrl.signal.aborted) setError(errorText(e));
			}
		);
		return () => ctrl.abort();
	}, [threadId, version, tries]);

	if (error || !files) return <EnvironmentState open={open} thread={thread} error={error && error[0].toUpperCase() + error.slice(1)} retry={() => setTries(tries + 1)} />;

	const { paths, truncated } = files;
	const searching = !!text.trim();
	const hits = searching ? search(paths, text) : paths;
	const rows: Entry[] = searching ? hits.map((path) => ({ path, name: path, depth: 0, folder: false, open: false })) : entries(paths, folders);
	const press = (e: Entry) => (e.folder ? setFolders({ ...folders, [e.path]: !e.open }) : router.push({ pathname: '/t/[id]/file', params: { id: threadId, path: e.path } }));

	return (
		<>
			<Stack.SearchBar placeholder="Filter files" autoCapitalize="none" hideWhenScrolling={false} onChangeText={(e) => setText(e.nativeEvent.text)} onCancelButtonPress={() => setText('')} />
			<LegendList
				data={rows}
				keyExtractor={(e) => e.path + (e.folder ? '/' : '')}
				renderItem={({ item }: { item: Entry }) => <FileRow entry={item} onPress={press} />}
				estimatedItemSize={44}
				recycleItems
				contentInsetAdjustmentBehavior="automatic"
				keyboardDismissMode="on-drag"
				keyboardShouldPersistTaps="handled"
				ListHeaderComponent={
					<Text kind="foot" tone="muted" style={styles.count}>
						{hits.length} of {paths.length} files{truncated ? ', the list is truncated' : ''}
					</Text>
				}
				ListEmptyComponent={searching ? <Empty icon="magnifyingglass" title="No file matches" text={text.trim()} /> : <Empty icon="folder" title="No files yet" />}
			/>
		</>
	);
}

function FileRow({ entry: e, onPress }: { entry: Entry; onPress: (e: Entry) => void }) {
	const at = e.name.lastIndexOf('/') + 1;
	return (
		<Row
			style={{ paddingLeft: gutter + Math.min(e.depth, 8) * space.l }}
			accessibilityLabel={e.folder ? `${e.name}, folder, ${e.open ? 'open' : 'closed'}` : e.path}
			leading={
				<View style={styles.lead}>
					{e.folder && <Icon name={e.open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" weight="semibold" style={styles.chevron} />}
					<Icon name={e.folder ? 'folder.fill' : 'doc.text'} size={16} color={e.folder ? color.mutedFg : color.faint} />
				</View>
			}
			title={
				<Text kind="callout" numberOfLines={1} ellipsizeMode="head">
					{at > 0 && <Text kind="callout" tone="muted">{e.name.slice(0, at)}</Text>}
					{e.name.slice(at)}
				</Text>
			}
			onPress={() => onPress(e)}
		/>
	);
}

const styles = StyleSheet.create({
	count: { paddingHorizontal: gutter, paddingVertical: space.s },
	lead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, minWidth: 40 },
	chevron: { width: 14, alignItems: 'center' }
});
