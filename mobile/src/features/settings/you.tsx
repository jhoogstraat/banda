import { useCallback, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Section } from '@expo/ui/swift-ui';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import { settingsApi, userApi, errorText } from '@/api/client';
import { signOut } from '@/state/account';
import { userName } from '@/state/inbox';
import { openWeb } from '@/state/links';
import { forges, loadGitHub, loadGitLab, loadSettings, settings } from '@/state/settings';
import { useStore } from '@/state/store';
import { connectUrl, gitLabConnectUrl } from '@web/forge.ts';
import { since } from '@web/format.ts';
import { AuthMethod, LoginAction, LoginState, PermissionMode, type AppSession, type ForgeConnection, type HarnessAccount } from '@web/gen/banda/v1/banda_pb.js';
import { efforts, models } from '@web/options.ts';
import { permissionLabel, permissionModes } from '@web/permissions.ts';
import { profiles } from '@web/profiles.ts';
import { color, confirm } from '@/ui';
import { ActRow, FormPage, GoRow, Hint, Line, Loading, PickRow, Problem, TextRow, useAct } from './form';
import { SecretsForm } from './secrets';

/** My settings, asked afresh whenever a page of them opens. */
function useSettings() {
	useFocusEffect(useCallback(() => void loadSettings(), []));
	return useStore(settings, (s) => s);
}

// [dot color, label] of an account.
function status(a: HarnessAccount) {
	if (a.authMethod === AuthMethod.API_KEY) return a.apiKeySet ? ([color.success, 'Connected (API key)'] as const) : ([color.attention, 'No API key'] as const);
	if (a.loginState === LoginState.LOGGED_IN) return [color.success, 'Connected (subscription)'] as const;
	if (a.loginState === LoginState.LOGGED_OUT) return [color.attention, 'Not logged in'] as const;
	return [color.faint, 'Not checked yet'] as const;
}

export function ClaudeScreen() {
	const { res, error: loadError } = useSettings();
	return (
		<FormPage>
			{!res && <Section>{loadError ? <Problem text={loadError} /> : <Loading />}</Section>}
			{res?.accounts.map((a) => <Account key={a.harness} account={a} named={res.accounts.length > 1} />)}
			{res && !res.accounts.length && (
				<Section>
					<Hint>No accounts.</Hint>
				</Section>
			)}
		</FormPage>
	);
}

function Account({ account: a, named }: { account: HarnessAccount; named: boolean }) {
	const { busy, error, act } = useAct(loadSettings);
	// The method picked but not saved yet: being saved, or an API key waiting for a key.
	const [chosen, setChosen] = useState<AuthMethod>();
	const [key, setKey] = useState('');
	const [saved, setSaved] = useState(0);
	const [dot, label] = status(a);
	const method = (chosen ?? a.authMethod) || AuthMethod.SUBSCRIPTION;
	const subscription = a.authMethod !== AuthMethod.API_KEY;
	const out = a.loginState === LoginState.LOGGED_IN;
	const name = a.displayName || a.harness;

	async function pick(m: AuthMethod) {
		setChosen(m);
		if (m === AuthMethod.API_KEY && !a.apiKeySet) return;
		if (m !== a.authMethod) await act('method', () => settingsApi.setAuthMethod({ harness: a.harness, authMethod: m }));
		setChosen(undefined);
	}
	async function saveKey() {
		if (!key.trim()) return;
		if (await act('key', () => settingsApi.setAuthMethod({ harness: a.harness, authMethod: AuthMethod.API_KEY, apiKey: key.trim() }))) {
			setKey('');
			setSaved(saved + 1);
			setChosen(undefined);
		}
	}
	const login = () => router.push({ pathname: '/settings/login', params: { harness: a.harness, name, action: String(out ? LoginAction.LOGOUT : LoginAction.LOGIN) } });

	return (
		<>
			<Section title={named ? name : undefined} footer={<Hint>Applies to environments started afterwards.</Hint>}>
				<Line title={label} dot={dot} note={subscription && a.loginCheckedAt ? `Checked ${since(a.loginCheckedAt)}` : undefined} />
				<PickRow
					label="Sign in with"
					value={String(method)}
					options={[[String(AuthMethod.SUBSCRIPTION), 'Subscription'], [String(AuthMethod.API_KEY), 'API key']]}
					onPick={(v) => pick(Number(v))}
				/>
				{subscription && method === AuthMethod.SUBSCRIPTION && out && <ActRow title="Log out" destructive onPress={login} />}
				<Problem text={error} />
			</Section>
			{subscription && method === AuthMethod.SUBSCRIPTION && !out && (
				<Section>
					<ActRow title="Connect" main onPress={login} />
				</Section>
			)}
			{method === AuthMethod.API_KEY && (
				<Section title="API key" footer={<Hint>Write-only: nobody can read it back, not even you.</Hint>}>
					<TextRow round={saved} label="Key" secure mono placeholder={a.apiKeySet ? 'Replace the stored key' : 'sk-ant-…'} onChange={setKey} onSubmit={saveKey} />
					<ActRow title="Save key" disabled={!key.trim()} busy={busy === 'key'} onPress={saveKey} />
				</Section>
			)}
		</>
	);
}

/** One forge host: connected as @login, broken, or not connected. */
function Forge({ name, host, showHost, conn, connect, reload, note, disconnect, body }: {
	name: string;
	host: string;
	showHost: boolean;
	conn?: ForgeConnection;
	connect: string;
	reload: () => Promise<unknown>;
	/** What connecting involves. */
	note?: string;
	disconnect: () => Promise<unknown>;
	/** What disconnecting does. */
	body: string;
}) {
	const { busy, error, act } = useAct(reload);
	const title = showHost ? `${name} on ${host}` : name;
	async function drop() {
		if (await confirm(`Disconnect ${title}?`, body, 'Disconnect', true)) await act('drop', disconnect);
	}
	return (
		<Section title={title} footer={!conn || conn.broken ? <Hint>{`${note ? `${note} ` : ''}The browser opens for it; close it when it says you’re connected.`}</Hint> : undefined}>
			{conn?.broken ? (
				<Line title={`${name} no longer accepts your connection as @${conn.login}`} dot={color.attention} />
			) : conn ? (
				<Line title={`Connected as @${conn.login}`} dot={color.success} note={since(conn.connectedAt)} />
			) : (
				<Line title="Not connected" dot={color.faint} />
			)}
			{(!conn || conn.broken) && <ActRow title={`${conn ? 'Reconnect' : 'Connect'} ${name}`} icon="arrow.up.right" onPress={() => openWeb(connect).finally(reload)} />}
			{conn && <ActRow title="Disconnect" destructive busy={busy === 'drop'} onPress={drop} />}
			<Problem text={error} />
		</Section>
	);
}

/** My own forge accounts, one per forge and host the team has set up. Pull requests and pushes from my threads then go out as me. */
export function AccountsScreen() {
	const { github: gh, gitlab: gl, githubError, gitlabError } = useStore(forges, (s) => s);
	useFocusEffect(useCallback(() => void (loadGitHub(), loadGitLab()), []));
	const app = gh?.app;
	const conn = gh?.connection;
	const host = app?.host || 'github.com';
	const change = gh?.lastChange;
	const ready = gl?.hosts.filter((h) => h.app && !h.app.error) ?? [];
	const gitlabBroken = !!gl?.hosts.some((h) => h.app?.error);
	// Someone replaced or removed a host's application, which ended everyone's connection through the old one.
	const ended =
		gl?.hosts.filter((h) => !h.connection && ((h.lastChange?.action === 'replaced' && h.app?.applicationId === h.lastChange.applicationId) || (h.lastChange?.action === 'removed' && !h.app))) ?? [];
	// GitLab shows once the team uses it; GitHub unless only GitLab is in use (it is the default forge).
	const showGitLab = ready.length > 0 || gitlabBroken || ended.length > 0;
	const showGitHub = !!app || !!gh?.legacyToken || change?.action === 'removed' || !showGitLab;
	const loading = (!gh && !githubError) || (!gl && !gitlabError);

	const legacy = !gh?.legacyToken
		? ''
		: conn && !conn.broken
			? `Your GIT_TOKEN secret is no longer used on ${host}. Delete it unless you need it elsewhere.`
			: app && !app.error
				? `Until you connect, Banda uses your GIT_TOKEN secret on ${host}. Personal tokens there are deprecated.`
				: 'Meanwhile Banda uses your GIT_TOKEN secret.';
	const was = change?.wasSlug ? ` (${change.action === 'replaced' ? 'it was ' : ''}${change.wasSlug}${change.action === 'replaced' && change.wasOwner ? `, owned by ${change.wasOwner}` : ''})` : '';
	const changed =
		!change || conn || !(change.action === 'removed' ? !app : change.action === 'replaced' && change.slug === app?.slug)
			? ''
			: change.action === 'replaced'
				? `${userName(change.by)} replaced the team’s GitHub App ${since(change.at)}${was}, which ended every connection to the old one. Connect again to keep working as you.`
				: `${userName(change.by)} removed the team’s GitHub App ${since(change.at)}${was}, which ended every connection to it.`;

	const unavailable = (name: 'GitHub' | 'GitLab', broken: boolean) => (
		<Section title={name}>
			<Line
				title={broken ? `The team’s ${name === 'GitHub' ? 'GitHub App' : 'GitLab application'} needs attention before you can connect.` : 'Nothing to connect yet: the team’s GitHub App isn’t set up.'}
				dot={broken ? color.attention : undefined}
			/>
			<GoRow title={broken ? 'See what’s wrong' : 'Set it up'} onPress={() => router.push(name === 'GitHub' ? '/settings/github' : '/settings/gitlab')} />
		</Section>
	);

	return (
		<FormPage>
			<Section>
				<Hint>Connect once, so your threads open pull requests and push as you.</Hint>
				{loading && <Loading />}
				<Problem text={githubError || gitlabError} />
			</Section>
			{!loading && gh && showGitHub && (
				<>
					{app && !app.error ? (
						<Forge
							name="GitHub"
							host={host}
							showHost={host !== 'github.com'}
							conn={conn}
							connect={connectUrl}
							reload={loadGitHub}
							disconnect={() => settingsApi.disconnectGitHub({})}
							body={`Banda revokes its access to @${conn?.login}. Pull requests and pushes from your threads stop until you connect again.`}
						/>
					) : (
						unavailable('GitHub', !!app?.error)
					)}
					{(legacy || changed) && (
						<Section>
							{changed ? <Hint>{changed}</Hint> : null}
							{legacy ? <Hint>{legacy}</Hint> : null}
						</Section>
					)}
				</>
			)}
			{!loading && gl && showGitLab && (
				<>
					{ready.map((h) => (
						<Forge
							key={h.host}
							name="GitLab"
							host={h.host}
							showHost={ready.length > 1 || h.host !== 'gitlab.com'}
							conn={h.connection}
							connect={gitLabConnectUrl(h.host)}
							reload={loadGitLab}
							note="GitLab asks you to approve twice: once for Banda, once for git in your threads."
							disconnect={() => settingsApi.disconnectGitLab({ host: h.host })}
							body={`Banda revokes both of its tokens for @${h.connection?.login}. Merge requests and pushes from your threads stop until you connect again.`}
						/>
					))}
					{!ready.length && gitlabBroken && unavailable('GitLab', true)}
					{ready
						.filter((h) => h.app?.needsAttention)
						.map((h) => (
							<Section key={h.host}>
								<Hint tone="warning">{`The team’s GitLab application for ${h.host} needs attention: GitLab refused its ID or secret, so Banda can’t renew connections there. Your tokens are kept.`}</Hint>
								<GoRow title="See the application" onPress={() => router.push('/settings/gitlab')} />
							</Section>
						))}
					{(ended.length > 0 || (gl.legacyToken && ready.length > 0)) && (
						<Section>
							{ended.map((h) => (
								<Hint key={h.host}>
									{`${userName(h.lastChange!.by)} ${h.lastChange!.action} the team’s GitLab application for ${h.host} ${since(h.lastChange!.at)}, which ended every connection ${h.lastChange!.action === 'replaced' ? 'to the old one. Connect again to keep working as you.' : 'to it.'}`}
								</Hint>
							))}
							{gl.legacyToken && ready.length > 0 && (
								<Hint>
									{ready.every((h) => h.connection && !h.connection.broken)
										? `Your GITLAB_TOKEN or GIT_TOKEN secret is no longer used on ${ready.map((h) => h.host).join(', ')}. Delete it unless you need it elsewhere.`
										: 'Until you connect, Banda uses your GITLAB_TOKEN or GIT_TOKEN secret. Personal tokens are deprecated where the team has an application.'}
								</Hint>
							)}
						</Section>
					)}
				</>
			)}
		</FormPage>
	);
}

export function GitIdentityScreen() {
	const { res, error: loadError } = useSettings();
	const git = res?.gitIdentity;
	return (
		<FormPage>
			{/* The fields start with what is saved, so they come once that is known. */}
			{res ? <GitForm name={git?.name ?? ''} email={git?.email ?? ''} signInName={git?.signInName ?? ''} signInEmail={git?.signInEmail ?? ''} /> : <Section>{loadError ? <Problem text={loadError} /> : <Loading />}</Section>}
		</FormPage>
	);
}

function GitForm(saved: { name: string; email: string; signInName: string; signInEmail: string }) {
	const { busy, error, act } = useAct(loadSettings);
	const [name, setName] = useState(saved.name);
	const [email, setEmail] = useState(saved.email);
	const by = `${name.trim() || saved.signInName || 'Banda'} <${email.trim() || saved.signInEmail || 'banda@localhost'}>`;
	const save = () => act('save', () => settingsApi.setGitIdentity({ name: name.trim(), email: email.trim() }));
	return (
		<Section footer={<Hint>{`Commits are by ${by}. Empty fields use your sign-in’s; a thread handed to you uses yours. Applies to environments started afterwards.`}</Hint>}>
			<TextRow label="Name" start={saved.name} placeholder={saved.signInName || 'Name'} capitals="words" onChange={setName} onSubmit={save} />
			<TextRow label="Email" start={saved.email} placeholder={saved.signInEmail || 'Email'} keyboard="email-address" onChange={setEmail} onSubmit={save} />
			<ActRow title="Save" busy={busy === 'save'} disabled={name.trim() === saved.name && email.trim() === saved.email} onPress={save} />
			<Problem text={error} />
		</Section>
	);
}

type Defaults = { model: string; effort: string; permissions: string };
const pairs = (list: string[]) => list.map((x) => [x, x] as const);

/** What the new-thread page starts with. */
export function DefaultsScreen() {
	const { res, error: loadError } = useSettings();
	const { error, act } = useAct(loadSettings);
	// The latest pick shows until it is saved and reloaded, so quick changes build on each other.
	const [picked, setPicked] = useState<Defaults>();
	const [profile, setProfile] = useState<string>();
	const saved = res?.threadDefaults;
	const shown = picked ?? { model: saved?.model || models[0], effort: saved?.effort || 'high', permissions: permissionLabel(saved?.permissionMode || PermissionMode.BYPASS) };
	async function set(change: Partial<Defaults>) {
		const d = { ...shown, ...change };
		setPicked(d);
		await act('defaults', () => settingsApi.setThreadDefaults({ defaults: { model: d.model, effort: d.effort, permissionMode: permissionModes[d.permissions] } }));
		setPicked((p) => (p === d ? undefined : p)); // saved and reloaded, or failed: the server's again
	}
	async function pick(name: string) {
		setProfile(name);
		await act('profile', () => settingsApi.setDefaultProfile({ profile: name }));
		setProfile((p) => (p === name ? undefined : p));
	}
	const current = profiles.find((p) => p.name === (profile ?? res?.defaultProfile)) ?? profiles[0];
	return (
		<FormPage>
			{res ? (
				<>
					<Section footer={<Hint>What the new-thread page starts with; change them per thread there.</Hint>}>
						<PickRow label="Model" value={shown.model} options={pairs(models.includes(shown.model) ? models : [shown.model, ...models])} onPick={(model) => set({ model })} />
						<PickRow label="Effort" value={shown.effort} options={pairs(efforts)} onPick={(effort) => set({ effort })} />
						<PickRow label="Permissions" value={shown.permissions} options={pairs(Object.keys(permissionModes))} onPick={(permissions) => set({ permissions })} />
						<Problem text={error} />
					</Section>
					<Section title="Agent profile" footer={<Hint>{current.note}</Hint>}>
						<PickRow label="Agent profile" value={current.name} options={profiles.map((p) => [p.name, p.label] as const)} inline onPick={pick} />
					</Section>
				</>
			) : (
				<Section>{loadError ? <Problem text={loadError} /> : <Loading />}</Section>
			)}
		</FormPage>
	);
}

export function SecretsScreen() {
	const { name } = useLocalSearchParams<{ name?: string }>();
	const { res, error } = useSettings();
	return (
		<SecretsForm
			title="Secrets"
			note="Passed to all your threads as environment variables."
			start={name}
			secrets={res?.secrets}
			loadError={error}
			reload={loadSettings}
			set={(name, value) => settingsApi.setSecret({ name, value })}
			remove={(name) => settingsApi.deleteSecret({ name })}
			gone="Environments started afterwards won’t have it."
		/>
	);
}

/** Where I'm signed in with the app, each to sign out. */
export function PhonesScreen() {
	const [sessions, setSessions] = useState<AppSession[]>();
	const [loadError, setLoadError] = useState('');
	const load = useCallback(
		() =>
			userApi.listAppSessions({}).then(
				(r) => (setSessions(r.sessions), setLoadError('')),
				(e) => setLoadError(errorText(e))
			),
		[]
	);
	useFocusEffect(useCallback(() => void load(), [load]));
	const { busy, error, act } = useAct(load);
	async function end(s: AppSession) {
		if (!(await confirm(`Sign out ${s.device}?`, 'Banda closes in the app there, and its notifications stop. You can sign in again from the app.', 'Sign out', true))) return;
		if (s.current) await signOut();
		else await act(s.id, () => userApi.revokeAppSession({ id: s.id }));
	}
	return (
		<FormPage>
			{!sessions && <Section>{loadError ? <Problem text={loadError} /> : <Loading />}</Section>}
			{error ? (
				<Section>
					<Problem text={error} />
				</Section>
			) : null}
			{sessions?.map((s) => (
				<Section key={s.id}>
					<Line title={s.current ? `${s.device} (this phone)` : s.device} note={`Signed in ${since(s.created)} · until ${s.expires ? timestampDate(s.expires).toLocaleDateString() : ''}`} />
					<ActRow title="Sign out" destructive busy={busy === s.id} onPress={() => end(s)} />
				</Section>
			))}
		</FormPage>
	);
}
