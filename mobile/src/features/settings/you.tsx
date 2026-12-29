import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Section } from '@expo/ui/swift-ui';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import { settingsApi, userApi } from '@/api/client';
import { signOut } from '@/state/account';
import { settings } from '@/state/settings';
import { useLoad, useResource } from '@/state/use-load';
import { since } from '@web/format.ts';
import { AuthMethod, LoginAction, LoginState, PermissionMode, type AppSession, type HarnessAccount } from '@web/gen/banda/v1/banda_pb.js';
import { efforts, models } from '@web/options.ts';
import { permissionLabel, permissionModes } from '@web/permissions.ts';
import { profiles } from '@web/profiles.ts';
import { color, confirm, useCall } from '@/ui';
import { ActRow, FormPage, Group, Hint, Line, PickRow, Problem, TextRow } from '@/ui/form';
import { SecretsForm } from './secrets';

// [dot color, label] of an account.
function status(a: HarnessAccount) {
	if (a.authMethod === AuthMethod.API_KEY) return a.apiKeySet ? ([color.success, 'Connected (API key)'] as const) : ([color.attention, 'No API key'] as const);
	if (a.loginState === LoginState.LOGGED_IN) return [color.success, 'Connected (subscription)'] as const;
	if (a.loginState === LoginState.LOGGED_OUT) return [color.attention, 'Not logged in'] as const;
	return [color.faint, 'Not checked yet'] as const;
}

export function ClaudeScreen() {
	const { data: res, error: loadError } = useResource(settings);
	return (
		<FormPage error={res ? '' : loadError}>
			{res?.accounts.map((a) => <Account key={a.harness} account={a} named={res.accounts.length > 1} />)}
			{res && !res.accounts.length && (
				<Group>
					<Hint>No accounts.</Hint>
				</Group>
			)}
		</FormPage>
	);
}

function Account({ account: a, named }: { account: HarnessAccount; named: boolean }) {
	const { running, error, run } = useCall(settings.load);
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
		if (m !== a.authMethod) await run(() => settingsApi.setAuthMethod({ harness: a.harness, authMethod: m }), { key: 'method', always: true });
		setChosen(undefined);
	}
	async function saveKey() {
		if (!key.trim()) return;
		if (await run(() => settingsApi.setAuthMethod({ harness: a.harness, authMethod: AuthMethod.API_KEY, apiKey: key.trim() }), { key: 'key' })) {
			setKey('');
			setSaved(saved + 1);
			setChosen(undefined);
		}
	}
	const login = () => router.push({ pathname: '/settings/[page]', params: { page: 'login', name, action: String(out ? LoginAction.LOGOUT : LoginAction.LOGIN) } });

	return (
		<>
			<Group title={named ? name : undefined} note="Applies to environments started afterwards.">
				<Line title={label} dot={dot} note={subscription && a.loginCheckedAt ? `Checked ${since(a.loginCheckedAt)}` : undefined} />
				<PickRow
					label="Sign in with"
					value={String(method)}
					options={[[String(AuthMethod.SUBSCRIPTION), 'Subscription'], [String(AuthMethod.API_KEY), 'API key']]}
					onPick={(v) => pick(Number(v))}
				/>
				{subscription && method === AuthMethod.SUBSCRIPTION && out && <ActRow title="Log out" destructive onPress={login} />}
				<Problem text={error} />
			</Group>
			{subscription && method === AuthMethod.SUBSCRIPTION && !out && (
				<Group>
					<ActRow title="Connect" main onPress={login} />
				</Group>
			)}
			{method === AuthMethod.API_KEY && (
				<Group title="API key" note="Write-only: nobody can read it back, not even you.">
					<TextRow round={saved} label="Key" secure mono placeholder={a.apiKeySet ? 'Replace the stored key' : 'sk-ant-…'} onChange={setKey} onSubmit={saveKey} />
					<ActRow title="Save key" disabled={!key.trim()} busy={running === 'key'} onPress={saveKey} />
				</Group>
			)}
		</>
	);
}

export function GitIdentityScreen() {
	const { data: res, error: loadError } = useResource(settings);
	const git = res?.gitIdentity;
	return (
		<FormPage error={res ? '' : loadError}>
			{/* The fields start with what is saved, so they come once that is known. */}
			{res && <GitForm name={git?.name ?? ''} email={git?.email ?? ''} signInName={git?.signInName ?? ''} signInEmail={git?.signInEmail ?? ''} />}
		</FormPage>
	);
}

function GitForm(saved: { name: string; email: string; signInName: string; signInEmail: string }) {
	const { busy, error, run } = useCall(settings.load);
	const [name, setName] = useState(saved.name);
	const [email, setEmail] = useState(saved.email);
	const by = `${name.trim() || saved.signInName || 'Banda'} <${email.trim() || saved.signInEmail || 'banda@localhost'}>`;
	const save = () => run(() => settingsApi.updateMe({ gitIdentity: { name: name.trim(), email: email.trim() } }));
	return (
		<Group note={`Commits are by ${by}. Empty fields use your sign-in’s; a thread handed to you uses yours. Applies to environments started afterwards.`}>
			<TextRow label="Name" start={saved.name} placeholder={saved.signInName || 'Name'} capitals="words" onChange={setName} onSubmit={save} />
			<TextRow label="Email" start={saved.email} placeholder={saved.signInEmail || 'Email'} keyboard="email-address" onChange={setEmail} onSubmit={save} />
			<ActRow title="Save" busy={busy} disabled={name.trim() === saved.name && email.trim() === saved.email} onPress={save} />
			<Problem text={error} />
		</Group>
	);
}

type Defaults = { model: string; effort: string; permissions: string; profile: string };

/** What the new-thread page starts with. */
export function DefaultsScreen() {
	const { data: res, error: loadError } = useResource(settings);
	const { error, run } = useCall(settings.load);
	// The latest pick shows until it is saved and reloaded, so quick changes build on each other.
	const [picked, setPicked] = useState<Defaults>();
	const saved = res?.threadDefaults;
	const shown = picked ?? { model: saved?.model || models[0], effort: saved?.effort || 'high', permissions: permissionLabel(saved?.permissionMode || PermissionMode.BYPASS), profile: saved?.profile ?? '' };
	async function set(change: Partial<Defaults>) {
		const d = { ...shown, ...change };
		setPicked(d);
		await run(() => settingsApi.updateMe({ threadDefaults: { ...d, permissionMode: permissionModes[d.permissions] } }), { always: true });
		setPicked((p) => (p === d ? undefined : p)); // saved and reloaded, or failed: the server's again
	}
	const current = profiles.find((p) => p.name === shown.profile) ?? profiles[0];
	return (
		<FormPage error={res ? '' : loadError}>
			{res && (
				<>
					<Group note="What the new-thread page starts with; change them per thread there.">
						<PickRow label="Model" value={shown.model} options={models} onPick={(model) => set({ model })} />
						<PickRow label="Effort" value={shown.effort} options={efforts} onPick={(effort) => set({ effort })} />
						<PickRow label="Permissions" value={shown.permissions} options={Object.keys(permissionModes)} onPick={(permissions) => set({ permissions })} />
						<Problem text={error} />
					</Group>
					<Group title="Agent profile" note={current.note}>
						<PickRow label="Agent profile" value={current.name} options={profiles.map((p) => [p.name, p.label] as const)} inline onPick={(profile) => set({ profile })} />
					</Group>
				</>
			)}
		</FormPage>
	);
}

export function SecretsScreen() {
	const { name } = useLocalSearchParams<{ name?: string }>();
	const { data: res, error, reload } = useResource(settings);
	return (
		<SecretsForm
			title="Secrets"
			note="Passed to all your threads as environment variables."
			start={name}
			secrets={res?.secrets}
			loadError={error}
			reload={reload}
			set={(name, value) => settingsApi.setSecret({ name, value })}
			remove={(name) => settingsApi.deleteSecret({ name })}
			gone="Environments started afterwards won’t have it."
		/>
	);
}

/** Where I'm signed in with the app, each to sign out. */
export function PhonesScreen() {
	const { data, error: loadError, reload } = useLoad(() => userApi.listAppSessions({}), []);
	const { running, error, run } = useCall(reload);
	async function end(s: AppSession) {
		if (!(await confirm(`Sign out ${s.device}?`, 'Banda closes in the app there, and its notifications stop. You can sign in again from the app.', 'Sign out', true))) return;
		if (s.current) await signOut();
		else await run(() => userApi.revokeAppSession({ id: s.id }), { key: s.id });
	}
	return (
		<FormPage error={error || (data ? '' : loadError)}>
			{data?.sessions.map((s) => (
				<Group key={s.id}>
					<Line title={s.current ? `${s.device} (this phone)` : s.device} note={`Signed in ${since(s.created)} · until ${s.expires ? timestampDate(s.expires).toLocaleDateString() : ''}`} />
					<ActRow title="Sign out" destructive busy={running === s.id} onPress={() => end(s)} />
				</Group>
			))}
		</FormPage>
	);
}
