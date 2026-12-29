// Connecting to a forge (GitHub, GitLab) and what its errors ask of a person. Shared with the mobile app.

/** Where connecting starts: the API sends the browser on to GitHub (internal/api/github.go). */
export const connectUrl = '/github/connect';

/** Where connecting to host starts: the API sends the browser on to GitLab, twice (internal/api/gitlab.go). */
export const gitLabConnectUrl = (host: string) => `/gitlab/connect?host=${encodeURIComponent(host)}`;

const hostOf = (url: string) => /^https?:\/\/(?:[^/@]*@)?([^/]+)/i.exec(url)?.[1].toLowerCase();

/**
 * The action a forge error names (see noToken and GitCredential in internal/api), as a link: connect or reconnect
 * GitHub or GitLab, install or check the team's GitHub App, set up or check GitLab, or add a secret. Undefined if it names none.
 * On a thread's page (thread), connecting goes straight to the forge and comes back to the thread; elsewhere to Settings.
 */
export function forgeAction(
	message: string,
	thread?: { id: string; repoUrl: string }
): { label: string; href: string; external?: boolean; connects?: 'github' | 'gitlab'; host?: string } | undefined {
	const back = thread ? `back=${encodeURIComponent(`/t/${thread.id}`)}` : '';
	const gitlabHost = thread && hostOf(thread.repoUrl);
	for (const [re, label] of [[/\breconnect GitHub in Settings/i, 'Reconnect GitHub'], [/\bconnect GitHub in Settings/i, 'Connect GitHub']] as const)
		if (re.test(message)) return { label, href: back ? `${connectUrl}?${back}` : '/settings#github', connects: 'github' };
	for (const [re, label] of [[/\breconnect GitLab in Settings/i, 'Reconnect GitLab'], [/\bconnect GitLab in Settings/i, 'Connect GitLab']] as const)
		if (re.test(message))
			return { label, href: back && gitlabHost ? `${gitLabConnectUrl(gitlabHost)}&${back}` : '/settings#gitlab', connects: 'gitlab', host: gitlabHost };
	if (/\bset up GitLab for \S+ in Settings/i.test(message)) return { label: 'Set up GitLab', href: '/settings#gitlab-app' };
	if (/\bsee GitLab in Settings|\bcheck the GitLab application in Settings/i.test(message)) return { label: 'Check GitLab', href: '/settings#gitlab-app' };
	if (/\bcheck the (GitHub )?app in Settings/i.test(message)) return { label: 'Check the GitHub App', href: '/settings#github-app' };
	const install = message.match(/https?:\/\/\S+\/installations\/new/);
	if (install) return { label: 'Install the GitHub App', href: install[0], external: true };
	const secret = message.match(/\badd ([A-Z_]+)(?: or [A-Z_]+)?(?: secret)? in Settings/);
	if (secret) return { label: `Add ${secret[1]} in Settings`, href: `/settings?secret=${secret[1]}#secrets` };
}
