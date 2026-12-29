import { useCallback, useEffect, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Section } from '@expo/ui/swift-ui';
import { errorText, settingsApi } from '@/api/client';
import { userName } from '@/state/inbox';
import { openHref, openWeb } from '@/state/links';
import { forges, loadGitHub, loadGitLab } from '@/state/settings';
import { useStore } from '@/state/store';
import { since } from '@web/format.ts';
import type { GitHubAppChange, GitHubInstallation, GitLabHost, SecretInfo } from '@web/gen/banda/v1/banda_pb.js';
import { color, confirm } from '@/ui';
import { ActRow, CopyRow, FormPage, GoRow, Hint, Line, Loading, PickRow, Problem, TextRow, useAct } from './form';
import { SecretsForm } from './secrets';

const was = (c: GitHubAppChange) => (c.wasSlug ? `, was ${c.wasSlug}${c.wasOwner ? ` owned by ${c.wasOwner}` : ''}` : '');
const repos = (i: GitHubInstallation) => (i.allRepositories ? 'All repositories' : i.repositories === 1 ? '1 repository' : `${i.repositories} repositories`);

/** The team's GitHub App: what it is and where it is installed. Creating it posts a form to GitHub, which the web's Settings does. */
export function GitHubScreen() {
	const { github: res, githubError } = useStore(forges, (s) => s);
	const { busy, error, act } = useAct(loadGitHub);
	const [installs, setInstalls] = useState<GitHubInstallation[]>();
	const [installsError, setInstallsError] = useState('');
	useFocusEffect(useCallback(() => void loadGitHub(), []));
	const app = res?.app?.error ? undefined : res?.app;
	const change = res?.lastChange;
	const slug = app?.slug;
	// Where it's installed: asked of GitHub only here, once the app exists.
	const ask = useCallback(
		(fresh: boolean) =>
			settingsApi.listGitHubInstallations({ fresh }).then(
				(r) => (setInstalls(r.installations), setInstallsError('')),
				(e) => setInstallsError(errorText(e))
			),
		[]
	);
	useEffect(() => {
		if (slug) ask(false);
	}, [slug, ask]);
	// Set up, install and replace in the browser; what changed there shows on coming back.
	const inBrowser = async (path: string) => {
		await openWeb(path);
		await loadGitHub();
		if (slug) await ask(true);
	};
	async function remove() {
		const what = app ? `${app.slug} on ${app.host}` : 'the app';
		const body = 'Everyone’s GitHub connections end, and pushes fall back to GIT_TOKEN secrets. The app stays on GitHub, where its owner can delete it. Settings shows everyone that you removed it.';
		if (await confirm(`Remove ${what} from Banda?`, body, 'Remove app', true)) await act('remove', () => settingsApi.removeGitHubApp({}));
	}

	const history = !app
		? ''
		: !app.createdBy
			? 'Set up by the deployment (the Secret banda-github-app): it is changed there, not here.'
			: change?.action === 'replaced' && change.slug === app.slug
				? `Replaced by ${userName(change.by)} · ${since(change.at)}${was(change)}`
				: `Set up by ${userName(app.createdBy)} · ${since(app.createdAt)}`;
	return (
		<FormPage>
			<Section>
				<Hint>Lets threads push and open pull requests with hour-long tokens for their own repository.</Hint>
				{!res && !githubError && <Loading />}
				<Problem text={error || githubError} />
			</Section>
			{res?.refusal && (
				<Section>
					<Hint tone="destructive">{`GitHub made ${res.refusal.slug} other than Banda asked for (${res.refusal.reason}), so Banda didn’t keep it. Delete it on GitHub, then create the app again.`}</Hint>
					<GoRow title="Delete it on GitHub" end="site" onPress={() => openHref(res.refusal!.deleteUrl)} />
				</Section>
			)}
			{res && !res.app && (
				<>
					<Section title="Not set up" footer={change?.action === 'removed' ? <Hint>{`Removed by ${userName(change.by)} · ${since(change.at)}${was(change)}`}</Hint> : undefined}>
						<Line title="1. Create the app on GitHub" />
						<Line title="2. Install it where your repositories are" />
						<Line title="3. Everyone connects their account" />
					</Section>
					<Section footer={<Hint>GitHub takes the app’s description from a browser: sign in there, then follow the steps under GitHub App.</Hint>}>
						<ActRow title="Set it up in the browser" main onPress={() => inBrowser('/settings#github-app')} />
					</Section>
				</>
			)}
			{res?.app?.error && (
				<Section>
					<Hint tone="destructive">{`Banda can’t use the app it has: ${res.app.error}. Fix the Secret, or remove it from Banda below and create the app again.`}</Hint>
				</Section>
			)}
			{app && (
				<>
					<Section footer={<Hint>{history}</Hint>}>
						<Line title={app.slug} note={`On ${app.host}${app.owner ? `, owned by ${app.owner}` : ''}`} />
						<GoRow title="View on GitHub" end="site" onPress={() => openHref(app.url)} />
						{app.personal && (
							<Hint tone="warning">{`Owned by ${app.owner}’s personal account: they reach every repository it’s installed on, whatever their own access. For an organization’s repositories, create it in the organization.`}</Hint>
						)}
					</Section>
					<Section title="Installed on" footer={installs && !installs.length ? <Hint>Pick the accounts and repositories threads work on. Until then pushes and pull requests use personal tokens.</Hint> : undefined}>
						{installsError ? <Problem text={installsError} /> : !installs ? <Loading /> : null}
						{installs?.map((i) => <GoRow key={i.account} title={i.account} note={repos(i)} end="site" onPress={() => openHref(i.manageUrl)} />)}
						{installs && !installs.length && <Line title="Not installed yet" dot={color.attention} />}
						{installs && <GoRow title={installs.length ? 'Install on another account' : 'Install on GitHub'} end="site" onPress={() => openHref(app.installUrl)} />}
					</Section>
					{!!installs?.length && (!res?.connection || res.connection.broken) && (
						<Section>
							<Hint>Everyone connects their own GitHub account once, under Accounts. You haven’t yet.</Hint>
							<GoRow title="Accounts" onPress={() => router.push('/settings/accounts')} />
						</Section>
					)}
				</>
			)}
			{res?.app && (
				<Section footer={app?.createdBy ? <Hint>Replacing it ends everyone’s GitHub connection.</Hint> : undefined}>
					{app?.createdBy && <GoRow title="Replace the app in the browser" end="site" onPress={() => inBrowser('/settings#github-app')} />}
					<ActRow title="Remove from Banda" destructive busy={busy === 'remove'} onPress={remove} />
				</Section>
			)}
		</FormPage>
	);
}

const short = (id: string) => (id.length > 12 ? `${id.slice(0, 12)}…` : id);

/** The team's GitLab application, one per host: what is there, and making one by hand step by step. */
export function GitLabScreen() {
	const { gitlab: res, gitlabError } = useStore(forges, (s) => s);
	const { busy, error, act } = useAct(loadGitLab);
	useFocusEffect(useCallback(() => void loadGitLab(), []));
	// The host walked through: one not set up yet, or one whose application is replaced.
	const [walking, setWalking] = useState('');
	const setUp = res?.hosts.filter((h) => h.app) ?? [];
	const unset = res?.hosts.filter((h) => !h.app) ?? [];
	const removed = unset.filter((h) => h.lastChange?.action === 'removed');
	const unconnected = setUp.find((h) => h.app && !h.app.error && (!h.connection || h.connection.broken));
	const h = res?.hosts.find((x) => x.host === walking);

	async function remove(host: string) {
		const body = 'Everyone’s GitLab connections there end and are revoked on GitLab, and pushes fall back to GIT_TOKEN secrets. The application stays on GitLab, where its owner can delete it. Settings shows everyone that you removed it.';
		if (await confirm(`Remove the GitLab application on ${host} from Banda?`, body, 'Remove application', true)) await act(host, () => settingsApi.removeGitLabApp({ host }));
	}
	const history = (x: GitLabHost) => {
		const c = x.lastChange;
		const app = x.app!;
		if (!app.createdBy) return `Set up by the deployment (the Secret banda-gitlab-app-${x.host.replace(':', '-')}): it is changed there, not here.`;
		if (c?.action === 'replaced' && c.applicationId === app.applicationId)
			return `Replaced by ${userName(c.by)} · ${since(c.at)}${c.wasApplicationId && c.wasApplicationId !== app.applicationId ? `, was ${short(c.wasApplicationId)}` : ''}`;
		return `Set up by ${userName(app.createdBy)} · ${since(app.createdAt)}`;
	};

	return (
		<FormPage>
			<Section>
				<Hint>Lets threads push and open merge requests with two-hour, git-only tokens. One application per host.</Hint>
				{!res && !gitlabError && <Loading />}
				<Problem text={error || gitlabError} />
				{res && !res.hosts.length && <Hint>Banda knows no GitLab host: name self-hosted ones in FORGE_HOSTS.</Hint>}
			</Section>
			{!h &&
				setUp.map((x) => (
					<Section key={x.host} title={x.host} footer={x.app!.error ? undefined : <Hint>{history(x)}</Hint>}>
						{x.app!.error ? (
							<Hint tone="destructive">{`Banda can’t use the application it has: ${x.app!.error}. Fix the Secret, or remove it from Banda and set it up again.`}</Hint>
						) : (
							<Line title={`Application ${short(x.app!.applicationId)}`} note="Checked with GitLab" dot={x.app!.needsAttention ? color.attention : color.success} />
						)}
						{x.app!.needsAttention && (
							<Hint tone="warning">{`GitLab refused this application’s ID or secret when renewing a connection: someone renewed the secret or deleted the application on GitLab. ${x.app!.createdBy ? 'Replace it with the current ones' : 'Update its Secret'}; connections keep their tokens meanwhile.`}</Hint>
						)}
						{x.app!.createdBy && !x.app!.error && <ActRow title="Replace" onPress={() => setWalking(x.host)} />}
						<ActRow title="Remove from Banda" destructive busy={busy === x.host} onPress={() => remove(x.host)} />
					</Section>
				))}
			{!h && unconnected && (
				<Section>
					<Hint>{`Everyone connects their own GitLab account once, under Accounts. You haven’t yet${setUp.length > 1 ? ` on ${unconnected.host}` : ''}.`}</Hint>
					<GoRow title="Accounts" onPress={() => router.push('/settings/accounts')} />
				</Section>
			)}
			{!h && removed.length > 0 && (
				<Section>
					{removed.map(({ host, lastChange: c }) => (
						<Hint key={host}>{`${userName(c!.by)} removed the application on ${host} · ${since(c!.at)}${c!.wasApplicationId ? `, was ${short(c!.wasApplicationId)}` : ''}`}</Hint>
					))}
				</Section>
			)}
			{!h && unset.length > 0 && (
				<Section
					title={setUp.length ? 'Another host' : 'Not set up'}
					footer={setUp.length ? undefined : <Hint>Only needed if the team’s repositories are on GitLab; until then, threads there push with a GIT_TOKEN secret.</Hint>}
				>
					{unset.map((x) => <GoRow key={x.host} title={`Set up ${x.host}`} onPress={() => setWalking(x.host)} />)}
				</Section>
			)}
			{h && res && <Walk key={h.host} h={h} redirectUri={res.redirectUri} scopes={res.scopes} close={() => setWalking('')} />}
		</FormPage>
	);
}

/** Making an application on GitLab, which has no way to create one for Banda: where, with which values, then its ID and secret. */
function Walk({ h, redirectUri, scopes, close }: { h: GitLabHost; redirectUri: string; scopes: string[]; close: () => void }) {
	const { busy, error, act } = useAct(loadGitLab);
	const replacing = !!h.app;
	// Not a person's account: whoever can edit it can take everyone's tokens.
	const [owner, setOwner] = useState('group');
	const [group, setGroup] = useState('');
	const [id, setId] = useState('');
	const [secret, setSecret] = useState('');
	const path = group.trim().replace(/^\/+|\/+$/g, '');
	const where = owner === 'admin' ? h.adminAppsUrl : path ? h.groupAppsUrl.replace('{group}', path) : '';
	async function save() {
		if (await act('save', () => settingsApi.setGitLabApp({ host: h.host, applicationId: id.trim(), secret: secret.trim(), replace: replacing }))) close();
	}
	return (
		<>
			<Section
				title={replacing ? `1. Create another application on ${h.host}` : `1. Create an application on ${h.host}`}
				footer={
					<Hint>
						{`${owner === 'admin' ? 'Needs an administrator, who can mark it trusted, which skips GitLab’s consent screens.' : 'Pick a group with few Owners, and you need to be one. It outlives any one person.'} Whoever can edit the application on GitLab (${owner === 'admin' ? 'the instance’s administrators' : 'the group’s Owners'}) can get tokens for every teammate who connects, so keep that circle small.`}
					</Hint>
				}
			>
				{h.adminAppsUrl ? <PickRow label="Owned by" value={owner} options={[['group', 'A group'], ['admin', 'The instance']]} onPick={setOwner} /> : null}
				{owner === 'group' && <TextRow label="Group path" placeholder="group/subgroup" keyboard="url" onChange={setGroup} />}
				{where ? <GoRow title="Open GitLab’s applications page" end="site" onPress={() => openHref(where)} /> : <Hint>Name the group to open its applications page.</Hint>}
			</Section>
			<Section title="Fill in there" footer={<Hint>Only these scopes: api is for merge requests and stays in Banda; write_repository is all a sandbox ever gets.</Hint>}>
				<CopyRow label="Name" text="Banda" note="Anything you like: people see it when they connect." />
				<CopyRow label="Redirect URI" text={redirectUri} note="Exactly this; GitLab sends people back here." />
				<Line title="Confidential: ticked" note="The default: only Banda knows its secret." />
				<Line title={`Scopes: ${scopes.join(', ')}`} />
			</Section>
			<Section
				title="2. Its ID and secret"
				footer={
					<Hint tone={replacing ? 'warning' : 'muted'}>
						{replacing
							? `Replacing application ${short(h.app!.applicationId)} ends everyone’s GitLab connection on ${h.host}: Banda revokes them and each teammate connects again. A new secret of the same application keeps them. Settings shows everyone that you replaced it.`
							: 'GitLab shows both once you save the application, the secret only then. Banda checks them with GitLab and keeps them where no sandbox can read them.'}
					</Hint>
				}
			>
				<TextRow label="Application ID" mono onChange={setId} />
				<TextRow label="Secret" secure mono onChange={setSecret} onSubmit={save} />
			</Section>
			<Section>
				<ActRow title={replacing ? 'Replace and check' : 'Save and check'} main={!replacing} destructive={replacing} busy={busy === 'save'} disabled={!id.trim() || !secret.trim()} onPress={save} />
				<Problem text={error} />
			</Section>
			<Section title="3. Everyone connects their account">
				<Hint>Under Accounts, once this is saved.</Hint>
				<ActRow title="Cancel" onPress={close} />
			</Section>
		</>
	);
}

/** In every thread of every teammate; anyone may replace or delete them. */
export function TeamSecretsScreen() {
	const [secrets, setSecrets] = useState<SecretInfo[]>();
	const [error, setError] = useState('');
	const load = useCallback(
		() =>
			settingsApi.listTeamSecrets({}).then(
				(r) => (setSecrets(r.secrets), setError('')),
				(e) => setError(errorText(e))
			),
		[]
	);
	useFocusEffect(useCallback(() => void load(), [load]));
	return (
		<SecretsForm
			title="Team secrets"
			note="In every teammate’s threads; a personal secret of the same name wins."
			secrets={secrets}
			loadError={error}
			reload={load}
			set={(name, value) => settingsApi.setTeamSecret({ name, value })}
			remove={(name) => settingsApi.deleteTeamSecret({ name })}
			gone="Everyone’s environments started afterwards won’t have it."
		/>
	);
}
