import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Button as SwiftButton, Section, SwipeActions } from '@expo/ui/swift-ui';
import { tint } from '@expo/ui/swift-ui/modifiers';
import { fetch } from 'expo/fetch';
import { settingsApi } from '@/api/client';
import { server } from '@/api/session';
import { userName } from '@/state/inbox';
import { identity, loadIdentity } from '@/state/settings';
import { useStore } from '@/state/store';
import { since } from '@web/format.ts';
import { jwksToPem, recipes, type Step } from '@web/identity-recipes.ts';
import { Alone, Button, choose, Chip, ChoiceMenu, Code, color, confirm, Empty, gutter, LoadState, Note, Shelf, space, Text } from '@/ui';
import { ActRow, CopyRow, FormPage, GoRow, Hint, Loading, Problem, TextRow, useAct } from './form';

/** Banda's issuer and the team's audiences: short-lived tokens naming each thread's owner, for secret managers and clouds to trust. */
export function WorkloadIdentityScreen() {
	const { wi, error: loadError } = useStore(identity, (s) => s);
	const { busy, error, act } = useAct(loadIdentity);
	const [audience, setAudience] = useState('');
	const [added, setAdded] = useState(0);
	useFocusEffect(useCallback(() => void loadIdentity(), []));
	async function add(aud: string) {
		if (!aud || !(await act('add', () => settingsApi.addIdTokenAudience({ audience: aud })))) return;
		setAudience('');
		setAdded(added + 1);
	}
	async function remove(aud: string) {
		if (await confirm(`Remove the audience ${aud}?`, 'Running threads lose its token within seconds.', 'Remove audience', true)) await act(aud, () => settingsApi.removeIdTokenAudience({ audience: aud }));
	}
	return (
		<FormPage>
			<Section>
				<Hint>Short-lived tokens naming each thread’s owner, for secret managers and clouds to trust.</Hint>
				{!wi && !loadError && <Loading />}
				<Problem text={loadError} />
				{wi && !wi.issuer.startsWith('https://') && (
					<Hint tone="warning">The issuer isn’t https: cloud providers require https and a valid certificate. Set PUBLIC_URL to Banda’s https address. A vault on your network can still trust its keys directly.</Hint>
				)}
			</Section>
			{wi && (
				<>
					<Section>
						<CopyRow label="Issuer" text={wi.issuer} />
						<CopyRow label="Public keys" text={wi.jwksUrl} />
					</Section>
					<Section title="Audiences" footer={<Hint>{wi.audiences.length ? 'A token for each in every running thread, renewed every few minutes.' : 'Off: threads get no tokens until the team adds an audience, the aud value your secret manager or cloud expects. Common ones: sts.amazonaws.com, vault, kubernetes.'}</Hint>}>
						{wi.audiences.map((a) => (
							<SwipeActions key={a.audience}>
								<GoRow
									title={a.audience}
									note={`Added by ${userName(a.addedBy)} · ${since(a.addedAt)}\n${a.path}`}
									mono
									end="menu"
									onPress={() =>
										choose([{ title: 'Recipes', run: () => router.push({ pathname: '/settings/recipes', params: { audience: a.audience } }) }, { title: 'Remove', destructive: true, run: () => remove(a.audience) }], a.audience)
									}
								/>
								<SwipeActions.Actions allowsFullSwipe={false}>
									<SwiftButton label="Remove" onPress={() => remove(a.audience)} modifiers={[tint(color.destructive as string)]} />
								</SwipeActions.Actions>
							</SwipeActions>
						))}
						<TextRow round={added} label="Audience" placeholder="sts.amazonaws.com" mono keyboard="url" onChange={setAudience} onSubmit={() => add(audience.trim())} />
						<ActRow title="Add audience" disabled={!audience.trim()} busy={busy === 'add'} onPress={() => add(audience.trim())} />
						<Problem text={error} />
					</Section>
					{wi.audiences.length > 0 && (
						<Section footer={<Hint>To trust these tokens in OpenBao or Vault, Infisical, AWS, Google Cloud and Kubernetes.</Hint>}>
							<GoRow title="Recipes" onPress={() => router.push('/settings/recipes')} />
						</Section>
					)}
				</>
			)}
		</FormPage>
	);
}

/** How a secret manager or cloud trusts these tokens, filled in with this Banda's values. */
export function RecipesScreen() {
	const params = useLocalSearchParams<{ audience?: string }>();
	const { wi, error } = useStore(identity, (s) => s);
	const [pems, setPems] = useState<string[]>([]);
	const [id, setId] = useState('');
	const [audience, setAudience] = useState(params.audience ?? '');
	const [forRepo, setForRepo] = useState<string>();
	useEffect(() => {
		if (!identity.get().wi) loadIdentity();
		// The public keys as PEM, for a vault that can't reach Banda.
		fetch(`${server()}/.well-known/jwks.json`)
			.then((r) => r.json())
			.then((j) => setPems(jwksToPem(j)))
			.catch(() => {}); // that step is left out
	}, []);
	const chosen = wi?.audiences.find((a) => a.audience === audience) ?? wi?.audiences[0];
	if (!wi) return <Alone><LoadState error={error} retry={loadIdentity} /></Alone>;
	if (!chosen)
		return (
			<Alone>
				<Empty icon="book.closed" title="No recipes yet" text="A recipe is filled in with an audience, and the team has none.">
					<Button title="Workload identity" onPress={() => router.replace('/settings/identity')} />
				</Empty>
			</Alone>
		);
	const repo = forRepo ?? wi.repos[0] ?? '';
	const all = recipes({ issuer: wi.issuer, audience: chosen.audience, path: chosen.path, repo, email: wi.email || 'you@example.com', pems });
	const r = all.find((x) => x.id === id) ?? all[0];
	const menu = (value: string, options: [string, string][], label: string, pick: (v: string) => void) => (
		<ChoiceMenu value={value} options={options} onPick={pick}>
			<Chip label={options.find(([v]) => v === value)?.[1] ?? value} trailing="chevron.up.chevron.down" accessibilityLabel={`${label}: ${value}`} />
		</ChoiceMenu>
	);
	return (
		<ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
			<View style={styles.chips}>
				{menu(r.id, all.map((x) => [x.id, x.label]), 'Recipe', setId)}
				{wi.audiences.length > 1 && menu(chosen.audience, wi.audiences.map((a) => [a.audience, a.audience]), 'Audience', setAudience)}
				{menu(repo, [...wi.repos.map((x) => [x, x] as [string, string]), ['', 'Any repository']], 'Only threads on', setForRepo)}
			</View>
			<Text kind="foot" tone="muted">
				{repo ? `Only threads on ${repo}; pick another or any. ` : 'Threads on any repository. '}
				Every recipe binds the person too: a thread’s repository is only what it was created with, and anyone can name any repository, so it narrows access and never grants it.
			</Text>
			<Text>{r.intro}</Text>
			{!wi.email && <Note tone="warning" icon="exclamationmark.triangle" text="You signed in without an email, so tokens can’t name you: the recipes show you@example.com." />}
			{r.steps.map((s) => <RecipeStep key={`${r.id} ${s.title}`} step={s} />)}
		</ScrollView>
	);
}

function RecipeStep({ step: s }: { step: Step }) {
	const [open, setOpen] = useState(!s.optional);
	return (
		<View style={styles.step}>
			{s.optional ? <Shelf title={s.title} open={open} onToggle={() => setOpen(!open)} inset={0} /> : <Text kind="heading">{s.title}</Text>}
			{open && s.note && (
				<Text kind="sub" tone="muted">
					{s.note}
				</Text>
			)}
			{open && s.code && <Code code={s.code} lang={s.lang} />}
		</View>
	);
}

const styles = StyleSheet.create({
	page: { paddingHorizontal: gutter, paddingBottom: space.xxl, gap: space.l },
	chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, paddingTop: space.s },
	step: { gap: space.s }
});
