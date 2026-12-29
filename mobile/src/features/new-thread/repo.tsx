import { useState } from 'react';
import { ScrollView } from 'react-native';
import { router, Stack } from 'expo-router';
import { api } from '@/api/client';
import { inbox, projects } from '@/state/inbox';
import { openInstead } from '@/state/links';
import { useStore } from '@/state/store';
import { pause, useLoad } from '@/state/use-load';
import { ErrorText, gutter, haptic, Icon, Note, ListRow, SectionTitle, Separator, space } from '@/ui';
import { forgeName } from '@web/forge.ts';
import { noRepo, projectName } from '@web/projects.ts';
import { pickRepo, useChoices } from './choices';

/** Where a new thread works: a project, one of my repositories on a forge, any URL, or no repository. */
export function RepoScreen() {
	const { repoUrl } = useChoices();
	const recent = useStore(inbox, projects).filter((url) => url !== noRepo);
	const [query, setQuery] = useState('');
	const typed = query.trim();
	const isUrl = /[:/@]/.test(typed); // a URL isn't searched

	// Without them a URL still works.
	const { data: mine, error: failed } = useLoad(() => api.listForgeRepos({}), []);
	// What is typed is searched on the forges too, for repositories beyond the first page.
	const { data: found = [] } = useLoad(async (signal) => {
		await pause(300);
		return typed && !isUrl && !signal.aborted ? (await api.listForgeRepos({ query: typed }, { signal })).repos : [];
	}, [typed]);

	const has = (s: string) => s.toLowerCase().includes(typed.toLowerCase());
	const known = [...new Set([repoUrl, ...recent])].filter((url) => url && url !== noRepo);
	const all = mine?.repos ?? [];
	const forge = [...all, ...found.filter((f) => !all.some((r) => r.url === f.url))].filter((r) => !known.includes(r.url) && has(r.name));
	const listed = known.filter(has);

	function pick(url: string) {
		haptic.pick();
		pickRepo(url);
		router.back();
	}
	const row = (url: string, title: string, note?: string) => (
		<ListRow key={url} icon={url === noRepo ? 'folder' : 'shippingbox'} title={title} subtitle={note} trailing={url === repoUrl ? <Icon name="checkmark" size={15} /> : undefined} onPress={() => pick(url)} />
	);

	return (
		<ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: space.xxl }}>
			<Stack.Screen options={{ title: 'Repository', presentation: 'modal' }} />
			<Stack.Toolbar placement="left">
				<Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.back()} />
			</Stack.Toolbar>
			<Stack.SearchBar placeholder="Search yours, or a URL" autoCapitalize="none" hideWhenScrolling={false} onChangeText={(e) => setQuery(e.nativeEvent.text)} onSearchButtonPress={() => isUrl && pick(typed)} />
			{isUrl && <ListRow icon="link" title={`Use ${typed}`} lines={2} onPress={() => pick(typed)} />}
			{!typed && row(noRepo, 'No repository', 'The agent works in an empty folder')}
			{listed.length > 0 && <SectionTitle title="Projects" />}
			{listed.map((url) => row(url, projectName(url)))}
			{forge.length > 0 && <SectionTitle title="Your repositories" />}
			{forge.slice(0, 40).map((r) => row(r.url, r.name, r.description || undefined))}
			{!!typed && !isUrl && !listed.length && !forge.length && <Note text="No repository matches. A URL works too." style={{ padding: gutter }} />}
			{!!mine?.connectHost && (
				<>
					<Separator />
					<ListRow
						icon="person.crop.circle.badge.plus"
						title={`Connect ${forgeName(mine.connectForge)} to list your repositories on ${mine.connectHost}`}
						lines={3}
						chevron
						onPress={() => openInstead('/settings/accounts')}
					/>
				</>
			)}
			{failed && <ErrorText text="Couldn't list your repositories. A URL still works." style={{ paddingHorizontal: gutter, paddingTop: space.m }} />}
		</ScrollView>
	);
}
