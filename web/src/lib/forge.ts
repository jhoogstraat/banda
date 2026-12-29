// Forges (GitHub, GitLab): the team's app on each, the caller's connection, what is said about both, and what a
// forge's errors ask of a person. Shared with the mobile app.
import { since } from './format.ts';
import type { Forge, GitHubInstallation } from './gen/banda/v1/banda_pb.js';

export const forgeName = (kind: string) => (kind === 'gitlab' ? 'GitLab' : 'GitHub');
const appName = (kind: string) => (kind === 'gitlab' ? 'GitLab application' : 'GitHub App');

/** Where connecting starts: the API sends the browser on to the forge (internal/api/forgeconnect.go). */
export const connectUrl = ({ kind, host }: { kind: string; host: string }) =>
	kind === 'gitlab' ? `/gitlab/connect?host=${encodeURIComponent(host)}` : '/github/connect';

/** The team's app there works. */
export const usable = (f: Forge) => !!f.app && !f.app.error;
export const connected = (f: Forge) => !!f.connection && !f.connection.broken;
/** There is an app to connect to, and I haven't, or it broke. */
export const unconnected = (f: Forge) => usable(f) && !connected(f);
/** Someone replaced or removed the app, which ended everyone's connection to it, and I haven't connected since. */
const ended = ({ app, connection, lastChange: c }: Forge) =>
	!connection && ((c?.action === 'replaced' && c.name === app?.name) || (c?.action === 'removed' && !app));

/** What Accounts shows per kind of forge: GitLab once the team uses it, GitHub (the default) unless only GitLab is in use. */
export function accounts(forges: Forge[]) {
	const [gitHub, gitLab] = ['github', 'gitlab'].map((kind) => {
		const hosts = forges.filter((f) => f.kind === kind);
		return { kind, ready: hosts.filter(usable), broken: hosts.some((f) => f.app?.error), ended: hosts.filter(ended), legacy: legacy(hosts), used: false };
	});
	gitLab.used = gitLab.ready.length > 0 || gitLab.broken || gitLab.ended.length > 0;
	gitHub.used = gitHub.ready.length > 0 || gitHub.broken || gitHub.ended.length > 0 || !!gitHub.legacy || !gitLab.used;
	return [gitHub, gitLab].filter((k) => k.used);
}

/** What becomes of a token someone keeps in a secret; "" without one. */
function legacy(hosts: Forge[]) {
	const [f] = hosts;
	const ready = hosts.filter(usable);
	if (!f?.legacyToken) return '';
	const names = f.kind === 'gitlab' ? 'GITLAB_TOKEN or GIT_TOKEN' : 'GIT_TOKEN';
	if (!ready.length) return f.kind === 'gitlab' ? '' : 'Meanwhile Banda uses your GIT_TOKEN secret.';
	if (ready.every(connected)) return `Your ${names} secret is no longer used on ${ready.map((r) => r.host).join(', ')}. Delete it unless you need it elsewhere.`;
	return f.kind === 'gitlab'
		? `Until you connect, Banda uses your ${names} secret. Personal tokens are deprecated where the team has an application.`
		: `Until you connect, Banda uses your ${names} secret on ${f.host}. Personal tokens there are deprecated.`;
}

/** What the person who changed the app did to everyone's connections, after their name. */
export function endedText({ kind, host, lastChange: c }: Forge) {
	const replaced = c?.action === 'replaced';
	const owner = replaced && c.wasOwner ? `, owned by ${c.wasOwner}` : '';
	const was = kind === 'github' && c?.wasName ? ` (${replaced ? 'it was ' : ''}${c.wasName}${owner})` : '';
	return `${c?.action} the team’s ${appName(kind)}${kind === 'gitlab' ? ` for ${host}` : ''} ${since(c?.at)}${was}, which ended every connection ${replaced ? 'to the old one. Connect again to keep working as you.' : 'to it.'}`;
}

/** Why there is nothing to connect to. */
export const unavailableText = (kind: string, broken: boolean) =>
	broken ? `The team’s ${appName(kind)} needs attention before you can connect.` : 'Nothing to connect yet: the team’s GitHub App isn’t set up.';

/** GitLab asks twice, once per grant (PLAN.md, GitLab application). */
export const connectNote = (kind: string) => (kind === 'gitlab' ? 'GitLab asks you to approve twice: once for Banda, once for git in your threads.' : '');

/** The outcome of a connect flow that didn't connect, as the API's redirect names it (?github=, ?gitlab=); login: see account. */
export function connectFailure(kind: string, outcome: string, login = '') {
	const name = forgeName(kind);
	return (
		{
			denied: `You cancelled on ${name}, so nothing was connected.${kind === 'gitlab' ? ' Banda needs both approvals: one for itself, one for git.' : ''}`,
			failed: `${name} didn’t finish connecting. Try again; if it keeps failing, the API log says why.`,
			state: 'That sign-in link expired or was started in another session. Connect again from here.',
			'no-app': `The team’s ${appName(kind)} isn’t set up${kind === 'gitlab' ? ' for that host' : ''} yet, so there is nothing to connect to.`,
			'cross-site': `Another site tried to connect your ${name} account, so Banda didn’t. Start connecting from Settings.`,
			account: `Both approvals have to come from one GitLab account, and the second came from another than @${login}. Nothing was connected: sign in to GitLab as @${login}, or as the account you mean for both, and connect again.`
		}[outcome] ?? ''
	);
}

/** A GitLab Application ID, cut short: they are 64 digits. */
export const shortId = (id: string) => (id.length > 12 ? `${id.slice(0, 12)}…` : id);

const was = ({ kind, app, lastChange: c }: Forge) =>
	c?.wasName && c.wasName !== app?.name ? `, was ${kind === 'gitlab' ? shortId(c.wasName) : c.wasName}${c.wasOwner ? ` owned by ${c.wasOwner}` : ''}` : '';

/** Who set the app up or replaced it, and when. */
export function appHistory(f: Forge, userName: (id: string) => string) {
	const { kind, host, app, lastChange: c } = f;
	const secret = kind === 'gitlab' ? `banda-gitlab-app-${host.replace(':', '-')}` : 'banda-github-app';
	if (!c || app?.byHand) return `Set up by the deployment (the Secret ${secret}): it is changed there, not here.`;
	return `${c.action === 'replaced' ? 'Replaced' : 'Set up'} by ${userName(c.by)} · ${since(c.at)}${was(f)}`;
}

/** Who removed the app, and when; "" if nobody did or there is another. */
export function removedText(f: Forge, userName: (id: string) => string) {
	const c = f.lastChange;
	if (c?.action !== 'removed' || f.app) return '';
	const by = f.kind === 'gitlab' ? `${userName(c.by)} removed the application on ${f.host}` : `Removed by ${userName(c.by)}`;
	return `${by} · ${since(c.at)}${was(f)}`;
}

/** What is wrong with an app; "" if nothing is. */
export function appProblem({ kind, app }: Forge) {
	if (app?.error)
		return kind === 'gitlab'
			? `Banda can’t use the application it has: ${app.error}. Fix the Secret, or remove it from Banda and set it up again.`
			: `Banda can’t use the app it has: ${app.error}. Fix the Secret, or remove it from Banda below and create the app again.`;
	return '';
}

/** The forge refused the app's own credentials: what to do, and what holds meanwhile. */
export function attentionText({ kind, app }: Forge) {
	if (!app?.needsAttention) return '';
	const what = kind === 'gitlab' ? 'application' : 'app';
	return `${forgeName(kind)} refused this ${what}’s ID or secret when renewing a connection: someone renewed the secret or deleted the ${what} on ${forgeName(kind)}. ${app.byHand ? 'Update its Secret' : 'Replace it with the current ones'}; connections keep their tokens meanwhile.`;
}

/** The app is there, and I haven't connected to it; on: " on <host>", when there are several. */
export const nudgeText = (kind: string, on = '') => `Everyone connects their own ${forgeName(kind)} account once, under Accounts. You haven’t yet${on}.`;

/** How much of an account the GitHub App reaches. */
export const reach = (i: GitHubInstallation) => (i.allRepositories ? 'All repositories' : i.repositories === 1 ? '1 repository' : `${i.repositories} repositories`);

export const personalText = (owner: string) =>
	`Owned by ${owner}’s personal account: they reach every repository it’s installed on, whatever their own access. For an organization’s repositories, create it in the organization.`;

/** Questions before something that can't be undone here. */
export const ask = {
	disconnect: ({ kind, host, connection }: Forge) =>
		kind === 'gitlab'
			? { title: `Disconnect GitLab on ${host}?`, body: `Banda revokes both of its tokens for @${connection?.login}. Merge requests and pushes from your threads stop until you connect again.`, action: 'Disconnect' }
			: { title: 'Disconnect GitHub?', body: `Banda revokes its access to @${connection?.login}. Pull requests and pushes from your threads stop until you connect again.`, action: 'Disconnect' },
	remove: ({ kind, host, app }: Forge) =>
		kind === 'gitlab'
			? {
					title: `Remove the GitLab application on ${host} from Banda?`,
					body: 'Everyone’s GitLab connections there end and are revoked on GitLab, and pushes fall back to GIT_TOKEN secrets. The application stays on GitLab, where its owner can delete it. Settings shows everyone that you removed it.',
					action: 'Remove application'
				}
			: {
					title: `Remove ${app?.name ? `${app.name} on ${host}` : 'the app'} from Banda?`,
					body: 'Everyone’s GitHub connections end, and pushes fall back to GIT_TOKEN secrets. The app stays on GitHub, where its owner can delete it. Settings shows everyone that you removed it.',
					action: 'Remove app'
				}
};

/** Where a GitLab application is made by hand: a group's page, or the instance's (none on gitlab.com). Not a person's account: whoever can edit it can take everyone's tokens. */
export function gitLabAppsUrl({ host, url }: Forge, owner: 'group' | 'admin', group: string) {
	const path = group.trim().replace(/^\/+|\/+$/g, '');
	if (owner === 'admin') return host === 'gitlab.com' ? '' : `${url}/admin/applications`;
	return path && `${url}/groups/${path}/-/settings/applications`;
}

const hostOf = (url: string) => /^https?:\/\/(?:[^/@]*@)?([^/]+)/i.exec(url)?.[1].toLowerCase();

/**
 * The action a forge error names (see noToken and GitCredential in internal/api), as a link: connect or reconnect
 * GitHub or GitLab, install or check the team's GitHub App, set up or check GitLab, or add a secret. Undefined if it names none.
 * On a thread's page (thread), connecting goes straight to the forge and comes back to the thread; elsewhere to Settings.
 */
export function forgeAction(
	message: string,
	thread?: { id: string; repoUrl: string }
): { label: string; href: string; external?: boolean; connects?: string; host?: string } | undefined {
	const back = thread ? `back=${encodeURIComponent(`/t/${thread.id}`)}` : '';
	const connect = message.match(/\b(re)?connect (GitHub|GitLab) in Settings/i);
	if (connect) {
		const connects = connect[2].toLowerCase();
		const host = (thread && hostOf(thread.repoUrl)) ?? '';
		const url = connectUrl({ kind: connects, host });
		const direct = back && (host || connects === 'github');
		return { label: `${connect[1] ? 'Reconnect' : 'Connect'} ${forgeName(connects)}`, href: direct ? `${url}${url.includes('?') ? '&' : '?'}${back}` : `/settings#${connects}`, connects, host };
	}
	if (/\bset up GitLab for \S+ in Settings/i.test(message)) return { label: 'Set up GitLab', href: '/settings#gitlab-app' };
	if (/\bsee GitLab in Settings|\bcheck the GitLab application in Settings/i.test(message)) return { label: 'Check GitLab', href: '/settings#gitlab-app' };
	if (/\bcheck the (GitHub )?app in Settings/i.test(message)) return { label: 'Check the GitHub App', href: '/settings#github-app' };
	const install = message.match(/https?:\/\/\S+\/installations\/new/);
	if (install) return { label: 'Install the GitHub App', href: install[0], external: true };
	const secret = message.match(/\badd ([A-Z_]+)(?: or [A-Z_]+)?(?: secret)? in Settings/);
	if (secret) return { label: `Add ${secret[1]} in Settings`, href: `/settings?secret=${secret[1]}#secrets` };
}
