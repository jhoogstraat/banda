import { useDeferredValue, useState } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { router, Stack } from 'expo-router';
import { SearchHit, useSearch } from '@/features/search';
import { inbox } from '@/state/inbox';
import { prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import { families, raceTitle, size, type Family } from '@web/inbox.ts';
import { matches, noRepo, projectName, projectOf } from '@web/projects.ts';
import type { SearchResult, Thread } from '@web/gen/banda/v1/banda_pb.js';
import { Button, color, Empty, gutter, Icon, LoadState, ListRow, SectionTitle, Separator, Shelf, Text } from '@/ui';
import { projectMenu } from '@/ui/project-menu';
import { ThreadRow } from './thread-row';

type Line =
	| { key: string; type: 'title'; title: string; count: number }
	| { key: string; type: 'shelf'; id: string; title: string; count: number; open: boolean }
	| { key: string; type: 'thread'; thread: Thread; depth: number; byline?: boolean; race?: Family; fold?: { id: string; count: number; open: boolean } }
	| { key: string; type: 'login' }
	| { key: string; type: 'hit'; hit: SearchResult }
	| { key: string; type: 'more'; query: string };

const shelves: [string, string][] = [
	['working', 'Working'],
	['earlier', 'Earlier'],
	['snoozed', 'Snoozed'],
	['settled', 'Settled']
];
const count = (list: Family[]) => list.reduce((n, f) => n + size(f), 0);

export function ThreadsScreen() {
	const { list, mentioned, loginNeeded, ready, offline, error, now } = useStore(inbox, (s) => s);
	const { project, shelves: opened } = useStore(prefs, (s) => s);
	const [unfolded, setUnfolded] = useState<Record<string, boolean>>({});
	const [query, setQuery] = useState('');
	const text = useDeferredValue(query);
	const hits = useSearch(text, { project });
	const searching = !!text.trim();
	const filter = { project, text };

	const lines: Line[] = [];
	const family = (f: Family, depth: number, section: string, byline?: boolean) => {
		const id = f.race ?? f.thread.id;
		const open = !!unfolded[id];
		lines.push({
			key: `${section}:${f.race ? 'race:' : ''}${id}`,
			type: 'thread',
			thread: f.thread,
			depth,
			byline,
			race: f.race ? f : undefined,
			fold: f.children.length ? { id, count: f.children.length, open } : undefined
		});
		if (open) for (const c of f.children) family(c, depth + 1, section);
	};
	const section = (title: string, all: Family[], byline?: boolean, extra = 0) => {
		if (!all.length && !extra) return;
		lines.push({ key: title, type: 'title', title, count: count(all) + extra });
		if (extra) lines.push({ key: 'login', type: 'login' });
		for (const f of all) family(f, 0, title, byline);
	};

	const by = families(list.filter((t) => matches(t, filter)), now);
	section('Mentioned', mentioned.filter((t) => matches(t, filter)).map((thread) => ({ thread, children: [] })), true);
	section('Needs input', by.needs, false, loginNeeded && !searching ? 1 : 0);
	section('Ready', by.ready);
	for (const [id, title] of shelves) {
		if (!by[id].length) continue;
		// While searching nothing hides what was found.
		const open = searching || opened.includes(id);
		lines.push({ key: id, type: 'shelf', id, title, count: count(by[id]), open });
		if (open) for (const f of by[id]) family(f, 0, id);
	}
	if (searching && hits.results?.length) {
		lines.push({ key: 'hits', type: 'title', title: 'In messages', count: hits.results.length });
		for (const hit of hits.results.slice(0, 8)) lines.push({ key: `${hit.threadId}#${hit.seq}`, type: 'hit', hit });
		lines.push({ key: 'more', type: 'more', query: text });
	}

	const projects = [...new Set([...list, ...mentioned].map(projectOf))];
	const toggleShelf = (id: string) => prefs.set({ shelves: opened.includes(id) ? opened.filter((s) => s !== id) : [...opened, id] });

	return (
		<>
			<Stack.SearchBar placeholder="Search" onChangeText={(e) => setQuery(e.nativeEvent.text)} onCancelButtonPress={() => setQuery('')} hideWhenScrolling />
			<Stack.Toolbar placement="right">
				{projectMenu(project, projects)}
			</Stack.Toolbar>
			<FlatList
				data={lines}
				keyExtractor={(l) => l.key}
				contentInsetAdjustmentBehavior="automatic"
				keyboardDismissMode="on-drag"
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={styles.list}
				ListHeaderComponent={offline && ready ? <Text kind="foot" tone="muted" style={styles.offline}>Reconnecting…</Text> : undefined}
				ItemSeparatorComponent={({ leadingItem }: { leadingItem: Line }) => (leadingItem.type === 'thread' || leadingItem.type === 'hit' ? <Separator inset={gutter + ('depth' in leadingItem ? leadingItem.depth * 16 : 0)} /> : null)}
				ListEmptyComponent={
					!ready ? (
						<LoadState error={error && `${error} Trying again…`} />
					) : searching ? (
						hits.loading ? <LoadState /> : <Empty icon="magnifyingglass" title="Nothing found" text={hits.error || `No thread or message matches “${text.trim()}”.`} />
					) : project ? (
						<Empty icon="line.3.horizontal.decrease" title="No threads here" text={`Nothing in ${project === noRepo ? 'threads without a repository' : projectName(project)}.`}>
							<Button title="All projects" onPress={() => prefs.set({ project: '' })} />
						</Empty>
					) : (
						<Empty icon="bubble.left.and.text.bubble.right" title="No threads yet" text="Describe a task and an agent starts working on it in its own environment.">
							<Button title="New thread" icon="square.and.pencil" look="filled" onPress={() => router.push('/new')} />
						</Empty>
					)
				}
				renderItem={({ item: l }) => {
					switch (l.type) {
						case 'title':
							return <SectionTitle title={l.title} trailing={<Text kind="sub" tone="muted">{l.count}</Text>} />;
						case 'shelf':
							return <Shelf title={l.title} count={l.count} open={l.open} onToggle={() => toggleShelf(l.id)} />;
						case 'login':
							return <ListRow title="Log in to Claude" subtitle="Your agents can’t run until you do." leading={<Icon name="key" size={18} tone="attention" />} chevron onPress={() => router.push('/settings/claude')} />;
						case 'hit':
							return <SearchHit hit={l.hit} />;
						case 'more':
							return <ListRow title="Search all messages" icon="magnifyingglass" chevron onPress={() => router.push(`/search?${new URLSearchParams({ q: l.query, ...(project && { repo: project }) })}`)} />;
						case 'thread':
							return (
								<ThreadRow
									thread={l.thread}
									now={now}
									depth={l.depth}
									byline={l.byline}
									race={l.race && { id: l.race.race!, title: raceTitle(l.thread), tries: l.race.children.length, unread: l.race.children.some((c) => c.thread.unread) }}
									fold={l.fold && { ...l.fold, toggle: () => setUnfolded((u) => ({ ...u, [l.fold!.id]: !l.fold!.open })) }}
								/>
							);
					}
				}}
			/>
		</>
	);
}

const styles = StyleSheet.create({
	list: { paddingBottom: 24, backgroundColor: color.bg },
	offline: { paddingHorizontal: gutter, paddingTop: 4 }
});
