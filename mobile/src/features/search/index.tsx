import { useEffect, useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import type { SearchBarCommands } from 'react-native-screens';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { api } from '@/api/client';
import { inbox, usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { pause, useLoad } from '@/state/use-load';
import { SearchKind } from '@web/gen/banda/v1/banda_pb.js';
import { noRepo, projectName, projectOf } from '@web/projects.ts';
import { ChoiceMenu, Empty, ErrorText, gutter, LoadState, Separator, space } from '@/ui';
import { DateChip } from './filters';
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
	const q = query.trim();
	const [from, to] = [after?.getTime(), before?.getTime()];
	const asked = JSON.stringify([q, actor, project, kind, from, to, limit]);
	const { data, error } = useLoad(async (signal) => {
		if (q) await pause(250);
		if (!q || signal.aborted) return undefined;
		const { results } = await api.search(
			{
				query: q,
				actor,
				repoUrl: project === noRepo ? '' : project || undefined, // unset is any project
				kind: kinds.find(([k]) => k === kind)?.[2],
				after: day(after),
				before: day(before, 1),
				limit
			},
			{ signal }
		);
		return { asked, results };
	}, [asked]);
	return { results: data?.results, error: q ? error : '', loading: !!q && !error && data?.asked !== asked };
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
	const known = [...new Set([...projects, ...(filters.project ? [filters.project] : [])])];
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
							<ChoiceMenu label="Person" value={filters.actor ?? ''} on={!!filters.actor} onPick={(actor) => set({ actor })} options={[['', 'Anyone'], ['agent', 'Agents'], ...users.map((u) => [u.id, u.name] as const)]} />
							<ChoiceMenu label="Kind" value={filters.kind ?? ''} on={!!filters.kind} onPick={(kind) => set({ kind })} options={kinds.map(([k, text]) => [k, text] as const)} />
							<ChoiceMenu label="Project" value={filters.project ?? ''} on={!!filters.project} onPick={(project) => set({ project })} options={[['', 'All projects'], ...known.map((u) => [u, projectName(u)] as const)]} />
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
