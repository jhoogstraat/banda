import { useRef, useState } from 'react';
import { router } from 'expo-router';
import { settingsApi } from '@/api/client';
import { userName } from '@/state/inbox';
import { openHref, openWeb } from '@/state/links';
import { forges } from '@/state/settings';
import { useLoad, useResource } from '@/state/use-load';
import {
	accounts, appHistory, appProblem, ask, attentionText, connected, connectNote, connectUrl, endedText, forgeName, gitLabAppsUrl, personalText, removedText, shortId, unavailableText, unconnected
} from '@web/forge.ts';
import { since } from '@web/format.ts';
import type { Forge, GitHubInstallation } from '@web/gen/banda/v1/banda_pb.js';
import { color, confirm, useCall } from '@/ui';
import { ActRow, CopyRow, FormPage, GoRow, Group, Hint, Line, Loading, PickRow, Problem, TextRow } from '@/ui/form';

/** Disconnecting me from a forge, or removing the team's app on it, once confirmed. */
function useEnd(what: 'disconnect' | 'remove') {
	const { running, error, run } = useCall(forges.load);
	const end = async (f: Forge) => {
		const { title, body, action } = ask[what](f);
		const call = () => (what === 'remove' ? settingsApi.removeForgeApp({ host: f.host }) : settingsApi.disconnectForge({ host: f.host }));
		if (await confirm(title, body, action, true)) await run(call, { key: f.host });
	};
	return { running, error, end };
}

/** One forge host: connected as @login, broken, or not connected. */
function Account({ f, showHost }: { f: Forge; showHost: boolean }) {
	const { running, error, end } = useEnd('disconnect');
	const name = forgeName(f.kind);
	const conn = f.connection;
	return (
		<Group
			title={showHost ? `${name} on ${f.host}` : name}
			note={connected(f) ? undefined : `${connectNote(f.kind)} The browser opens for it; close it when it says you’re connected.`.trim()}
		>
			{conn?.broken ? (
				<Line title={`${name} no longer accepts your connection as @${conn.login}`} dot={color.attention} />
			) : conn ? (
				<Line title={`Connected as @${conn.login}`} dot={color.success} note={since(conn.connectedAt)} />
			) : (
				<Line title="Not connected" dot={color.faint} />
			)}
			{!connected(f) && <ActRow title={`${conn ? 'Reconnect' : 'Connect'} ${name}`} icon="arrow.up.right" onPress={() => openWeb(connectUrl(f)).finally(forges.load)} />}
			{conn && <ActRow title="Disconnect" destructive busy={running === f.host} onPress={() => end(f)} />}
			<Problem text={error} />
		</Group>
	);
}

const teamPage = (kind: string) => (kind === 'gitlab' ? '/settings/gitlab-app' : '/settings/github-app');

/** My own forge accounts, one per forge and host the team has set up. Pull requests and pushes from my threads then go out as me. */
export function AccountsScreen() {
	const { data: res, error } = useResource(forges);
	return (
		<FormPage>
			<Group>
				<Hint>Connect once, so your threads open pull requests and push as you.</Hint>
				{!res && !error && <Loading />}
				<Problem text={error} />
			</Group>
			{accounts(res?.forges ?? []).map(({ kind, ready, broken, ended, legacy }) => [
				ready.map((f) => <Account key={f.host} f={f} showHost={ready.length > 1 || f.host !== `${kind}.com`} />),
				res && !ready.length && (broken || kind === 'github') && (
					<Group key={kind} title={forgeName(kind)}>
						<Line title={unavailableText(kind, broken)} dot={broken ? color.attention : undefined} />
						<GoRow title={broken ? 'See what’s wrong' : 'Set it up'} onPress={() => router.push(teamPage(kind))} />
					</Group>
				),
				ready
					.filter((f) => f.app?.needsAttention)
					.map((f) => (
						<Group key={`${f.host} attention`}>
							<Hint tone="warning">{`The team’s ${kind === 'gitlab' ? 'GitLab application' : 'GitHub App'} for ${f.host} needs attention: ${forgeName(kind)} refused its ID or secret, so Banda can’t renew connections there. Your tokens are kept.`}</Hint>
							<GoRow title={`See the ${kind === 'gitlab' ? 'application' : 'app'}`} onPress={() => router.push(teamPage(kind))} />
						</Group>
					)),
				(ended.length > 0 || !!legacy) && (
					<Group key={`${kind} notes`}>
						{ended.map((f) => <Hint key={f.host}>{`${userName(f.lastChange!.by)} ${endedText(f)}`}</Hint>)}
						{legacy ? <Hint>{legacy}</Hint> : null}
					</Group>
				)
			])}
		</FormPage>
	);
}

const repos = (i: GitHubInstallation) => (i.allRepositories ? 'All repositories' : i.repositories === 1 ? '1 repository' : `${i.repositories} repositories`);

/** What is wrong with the app: unusable, or refused by its forge. */
function Trouble({ f }: { f: Forge }) {
	return (
		<>
			{f.app?.error ? <Hint tone="destructive">{appProblem(f)}</Hint> : null}
			{f.app?.needsAttention ? <Hint tone="warning">{attentionText(f)}</Hint> : null}
		</>
	);
}

function Nudge({ f, on = '' }: { f: Forge; on?: string }) {
	return (
		<Group>
			<Hint>{`Everyone connects their own ${forgeName(f.kind)} account once, under Accounts. You haven’t yet${on}.`}</Hint>
			<GoRow title="Accounts" onPress={() => router.push('/settings/accounts')} />
		</Group>
	);
}

/** The team's GitHub App: what it is and where it is installed. Creating it posts a form to GitHub, which the web's Settings does. */
export function GitHubScreen() {
	const { data, error: loadError, reload } = useResource(forges);
	const { running, error, end } = useEnd('remove');
	const res = data?.forges.find((f) => f.kind === 'github');
	const app = res?.app?.error ? undefined : res?.app;
	const name = app?.name;
	const removed = res && removedText(res, userName);
	// Where it's installed: asked of GitHub only here, once the app exists.
	const fresh = useRef(false);
	const { data: installs, error: installsError, reload: again } = useLoad(async () => {
		if (!name) return undefined;
		const { installations } = await settingsApi.listGitHubInstallations({ fresh: fresh.current });
		fresh.current = false;
		return installations;
	}, [name]);
	// Set up, install and replace in the browser; what changed there shows on coming back.
	const inBrowser = async () => {
		await openWeb('/settings#github-app');
		fresh.current = true;
		await Promise.all([reload(), again()]);
	};

	return (
		<FormPage>
			<Group>
				<Hint>Lets threads push and open pull requests with hour-long tokens for their own repository.</Hint>
				{!res && !loadError && <Loading />}
				<Problem text={error || loadError} />
			</Group>
			{res?.refusal && (
				<Group>
					<Hint tone="destructive">{`GitHub made ${res.refusal.slug} other than Banda asked for (${res.refusal.reason}), so Banda didn’t keep it. Delete it on GitHub, then create the app again.`}</Hint>
					<GoRow title="Delete it on GitHub" end="site" onPress={() => openHref(res.refusal!.deleteUrl)} />
				</Group>
			)}
			{res && !res.app && (
				<>
					<Group title="Not set up" note={removed}>
						<Line title="1. Create the app on GitHub" />
						<Line title="2. Install it where your repositories are" />
						<Line title="3. Everyone connects their account" />
					</Group>
					<Group note="GitHub takes the app’s description from a browser: sign in there, then follow the steps under GitHub App.">
						<ActRow title="Set it up in the browser" main onPress={inBrowser} />
					</Group>
				</>
			)}
			{res && app && (
				<>
					<Group note={appHistory(res, userName)}>
						<Line title={app.name} note={`On ${res.host}${app.owner ? `, owned by ${app.owner}` : ''}`} />
						<GoRow title="View on GitHub" end="site" onPress={() => openHref(app.url)} />
						{app.personal && <Hint tone="warning">{personalText(app.owner)}</Hint>}
						<Trouble f={res} />
					</Group>
					<Group title="Installed on" note={installs && !installs.length ? 'Pick the accounts and repositories threads work on. Until then pushes and pull requests use personal tokens.' : undefined}>
						{installsError ? <Problem text={installsError} /> : !installs ? <Loading /> : null}
						{installs?.map((i) => <GoRow key={i.account} title={i.account} note={repos(i)} end="site" onPress={() => openHref(i.manageUrl)} />)}
						{installs && !installs.length && <Line title="Not installed yet" dot={color.attention} />}
						{installs && <GoRow title={installs.length ? 'Install on another account' : 'Install on GitHub'} end="site" onPress={() => openHref(app.installUrl)} />}
					</Group>
					{!!installs?.length && !connected(res) && <Nudge f={res} />}
				</>
			)}
			{res?.app?.error ? (
				<Group>
					<Trouble f={res} />
				</Group>
			) : null}
			{res?.app && (
				<Group note={app && !app.byHand ? 'Replacing it ends everyone’s GitHub connection.' : undefined}>
					{app && !app.byHand && <GoRow title="Replace the app in the browser" end="site" onPress={inBrowser} />}
					<ActRow title="Remove from Banda" destructive busy={running === res.host} onPress={() => end(res)} />
				</Group>
			)}
		</FormPage>
	);
}

/** The team's GitLab application, one per host: what is there, and making one by hand step by step. */
export function GitLabScreen() {
	const { data, error: loadError } = useResource(forges);
	const { running, error, end } = useEnd('remove');
	// The host walked through: one not set up yet, or one whose application is replaced.
	const [walking, setWalking] = useState('');
	const hosts = data?.forges.filter((f) => f.kind === 'gitlab') ?? [];
	const setUp = hosts.filter((f) => f.app);
	const unset = hosts.filter((f) => !f.app);
	const removed = unset.map((f) => removedText(f, userName)).filter(Boolean);
	const nudge = setUp.find(unconnected);
	const walked = hosts.find((f) => f.host === walking);

	return (
		<FormPage>
			<Group>
				<Hint>Lets threads push and open merge requests with two-hour, git-only tokens. One application per host.</Hint>
				{!data && !loadError && <Loading />}
				<Problem text={error || loadError} />
				{data && !hosts.length && <Hint>Banda knows no GitLab host: name self-hosted ones in FORGE_HOSTS.</Hint>}
			</Group>
			{walked ? (
				<Walk key={walked.host} f={walked} close={() => setWalking('')} />
			) : (
				<>
					{setUp.map((f) => (
						<Group key={f.host} title={f.host} note={f.app!.error ? undefined : appHistory(f, userName)}>
							{!f.app!.error && <Line title={`Application ${shortId(f.app!.name)}`} note="Checked with GitLab" dot={f.app!.needsAttention ? color.attention : color.success} />}
							<Trouble f={f} />
							{!f.app!.byHand && !f.app!.error && <ActRow title="Replace" onPress={() => setWalking(f.host)} />}
							<ActRow title="Remove from Banda" destructive busy={running === f.host} onPress={() => end(f)} />
						</Group>
					))}
					{nudge && <Nudge f={nudge} on={setUp.length > 1 ? ` on ${nudge.host}` : ''} />}
					{removed.length > 0 && (
						<Group>
							{removed.map((text) => <Hint key={text}>{text}</Hint>)}
						</Group>
					)}
					{unset.length > 0 && (
						<Group
							title={setUp.length ? 'Another host' : 'Not set up'}
							note={setUp.length ? undefined : 'Only needed if the team’s repositories are on GitLab; until then, threads there push with a GIT_TOKEN secret.'}
						>
							{unset.map((f) => <GoRow key={f.host} title={`Set up ${f.host}`} onPress={() => setWalking(f.host)} />)}
						</Group>
					)}
				</>
			)}
		</FormPage>
	);
}

/** Making an application on GitLab, which has no way to create one for Banda: where, with which values, then its ID and secret. */
function Walk({ f, close }: { f: Forge; close: () => void }) {
	const { running, error, run } = useCall(forges.load);
	const replacing = !!f.app;
	const [owner, setOwner] = useState<'group' | 'admin'>('group');
	const [group, setGroup] = useState('');
	const [id, setId] = useState('');
	const [secret, setSecret] = useState('');
	const where = gitLabAppsUrl(f, owner, group);
	async function save() {
		if (await run(() => settingsApi.setGitLabApp({ host: f.host, applicationId: id.trim(), secret: secret.trim(), replace: replacing }), { key: 'save' })) close();
	}
	return (
		<>
			<Group
				title={replacing ? `1. Create another application on ${f.host}` : `1. Create an application on ${f.host}`}
				note={`${owner === 'admin' ? 'Needs an administrator, who can mark it trusted, which skips GitLab’s consent screens.' : 'Pick a group with few Owners, and you need to be one. It outlives any one person.'} Whoever can edit the application on GitLab (${owner === 'admin' ? 'the instance’s administrators' : 'the group’s Owners'}) can get tokens for every teammate who connects, so keep that circle small.`}
			>
				{gitLabAppsUrl(f, 'admin', '') ? <PickRow label="Owned by" value={owner} options={[['group', 'A group'], ['admin', 'The instance']]} onPick={(v) => setOwner(v as typeof owner)} /> : null}
				{owner === 'group' && <TextRow label="Group path" placeholder="group/subgroup" keyboard="url" onChange={setGroup} />}
				{where ? <GoRow title="Open GitLab’s applications page" end="site" onPress={() => openHref(where)} /> : <Hint>Name the group to open its applications page.</Hint>}
			</Group>
			<Group title="Fill in there" note="Only these scopes: api is for merge requests and stays in Banda; write_repository is all a sandbox ever gets.">
				<CopyRow label="Name" text="Banda" note="Anything you like: people see it when they connect." />
				<CopyRow label="Redirect URI" text={f.redirectUri} note="Exactly this; GitLab sends people back here." />
				<Line title="Confidential: ticked" note="The default: only Banda knows its secret." />
				<Line title={`Scopes: ${f.scopes.join(', ')}`} />
			</Group>
			<Group
				title="2. Its ID and secret"
				tone={replacing ? 'warning' : 'muted'}
				note={
					replacing
						? `Replacing application ${shortId(f.app!.name)} ends everyone’s GitLab connection on ${f.host}: Banda revokes them and each teammate connects again. A new secret of the same application keeps them. Settings shows everyone that you replaced it.`
						: 'GitLab shows both once you save the application, the secret only then. Banda checks them with GitLab and keeps them where no sandbox can read them.'
				}
			>
				<TextRow label="Application ID" mono onChange={setId} />
				<TextRow label="Secret" secure mono onChange={setSecret} onSubmit={save} />
			</Group>
			<Group>
				<ActRow title={replacing ? 'Replace and check' : 'Save and check'} main={!replacing} destructive={replacing} busy={running === 'save'} disabled={!id.trim() || !secret.trim()} onPress={save} />
				<Problem text={error} />
			</Group>
			<Group title="3. Everyone connects their account">
				<Hint>Under Accounts, once this is saved.</Hint>
				<ActRow title="Cancel" onPress={close} />
			</Group>
		</>
	);
}
