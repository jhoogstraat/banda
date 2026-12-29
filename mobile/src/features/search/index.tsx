import { useEffect, useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import type { SearchBarCommands } from 'react-native-screens';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { inbox, usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { SearchKind, type SearchResult } from '@web/gen/banda/v1/banda_pb.js';
import { noRepo, projectName, projectOf } from '@web/projects.ts';
import { Empty, ErrorText, gutter, LoadState, Separator, space } from '@/ui';
import { DateChip, MenuChip } from './filters';
import { SearchHit } from './hit';

export { SearchHit };

const kinds: [string, string, SearchKind][] = [
	['', 'Everything', SearchKind.UNSPECIFIED],
	['people', 'Messages', SearchKind.PEOPLE],
	['agent', 'Agent replies', SearchKind.AGENT],
	['code', 'Tool calls and reviews', SearchKind.CODE]
];

type Filters = { actor?: string; /** A repo URL, `noRepo`, or '' for all. */ project?: string; kind?: string; after?: Date; before?: Date };

/** The start of `d`'s day, `plus` days later. */
const day = (d?: Date, plus = 0) => d && timestampFromDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus));

/** Searches everything said in every thread, a moment after the last change. */
export function useSearch(query: string, { actor = '', project = '', kind = '', after, before }: Filters, limit = 20) {
	const [state, setState] = useState<{ results?: SearchResult[]; error: string; loading: boolean }>({ error: '', loading: false });
	const q = query.trim();
	const [from, to] = [after?.getTime(), before?.getTime()];
	useEffect(() => {
		if (!q) return setState({ error: '', loading: false });
		const ctrl = new AbortController();
		setState((s) => ({ ...s, loading: true }));
		const timer = setTimeout(async () => {
			try {
				const { results } = await api.search(
					{
						query: q,
						actor,
						repoUrl: project === noRepo ? '' : project || undefined, // unset is any project
						kind: kinds.find(([k]) => k === kind)?.[2],
						after: day(from ? new Date(from) : undefined),
						before: day(to ? new Date(to) : undefined, 1),
						limit
					},
					{ signal: ctrl.signal }
				);
				setState({ results, error: '', loading: false });
			} catch (e) {
				if (!ctrl.signal.aborted) setState({ error: errorText(e), loading: false });
			}
		}, 250);
		return () => {
			clearTimeout(timer);
			ctrl.abort();
		};
	}, [q, actor, project, kind, from, to, limit]);
	return state;
}

/** Everything the team and its agents said. The web's parameters: q, actor, repo, kind, after, before. */
export function SearchScreen() {
	const p = useLocalSearchParams<{ q?: string; actor?: string; repo?: string; kind?: string; after?: string; before?: string }>();
	const [query, setQuery] = useState(p.q ?? '');
	const [filters, setFilters] = useState<Filters>({
		actor: p.actor,
		project: p.repo,
		kind: p.kind,
		after: p.after ? new Date(`${p.after}T00:00`) : undefined,
		before: p.before ? new Date(`${p.before}T00:00`) : undefined
	});
	const bar = useRef<SearchBarCommands>(null);
	// The native field starts empty, whatever the link asks for.
	useEffect(() => {
		if (!p.q) return;
		const timer = setTimeout(() => bar.current?.setText(p.q!), 300); // the header renders after the page
		return () => clearTimeout(timer);
	}, [p.q]);
	const { users } = usePeople();
	const projects = useStore(inbox, (s) => [...new Set([...s.list, ...s.mentioned].map(projectOf))]);
	const { results, error, loading } = useSearch(query, filters, 50);
	const set = (change: Filters) => setFilters((f) => ({ ...f, ...change }));

	return (
		<>
			<Stack.SearchBar
				ref={bar}
				placeholder="Messages, replies, commands, files"
				autoFocus={!p.q}
				hideWhenScrolling={false}
				onChangeText={(e) => setQuery(e.nativeEvent.text)}
				onCancelButtonPress={() => setQuery('')}
			/>
			<FlatList
				data={query.trim() ? results : []}
				keyExtractor={(h) => `${h.threadId}#${h.seq}`}
				renderItem={({ item }) => <SearchHit hit={item} project />}
				ItemSeparatorComponent={() => <Separator />}
				contentInsetAdjustmentBehavior="automatic"
				keyboardDismissMode="on-drag"
				keyboardShouldPersistTaps="handled"
				ListHeaderComponent={
					<>
						<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} keyboardShouldPersistTaps="handled">
							<MenuChip label="Person" value={filters.actor ?? ''} onPick={(actor) => set({ actor })} options={[['', 'Anyone'], ['agent', 'Agents'], ...users.map((u): [string, string] => [u.id, u.name])]} />
							<MenuChip label="Kind" value={filters.kind ?? ''} onPick={(kind) => set({ kind })} options={kinds.map(([k, l]) => [k, l])} />
							<MenuChip
								label="Project"
								value={filters.project ?? ''}
								onPick={(project) => set({ project })}
								options={[['', 'All projects'], ...[...new Set([...projects, ...(filters.project ? [filters.project] : [])])].map((u): [string, string] => [u, projectName(u)])]}
							/>
							<DateChip label="From" value={filters.after} onPick={(after) => set({ after })} />
							<DateChip label="To" value={filters.before} onPick={(before) => set({ before })} />
						</ScrollView>
						<ErrorText text={error} style={styles.error} />
					</>
				}
				ListEmptyComponent={
					loading ? (
						<LoadState />
					) : query.trim() && !error ? (
						<Empty icon="magnifyingglass" title="Nothing found" />
					) : error ? undefined : (
						<Empty icon="text.magnifyingglass" title="Search everything" text="Everything said in every thread: by people, by agents, and what the agents ran." />
					)
				}
			/>
		</>
	);
}

const styles = StyleSheet.create({
	filters: { gap: space.s, paddingHorizontal: gutter, paddingVertical: space.s },
	error: { paddingHorizontal: gutter, paddingVertical: space.s }
});
