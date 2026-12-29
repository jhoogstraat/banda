// The team's GitHub App and the caller's connection to it, shared by the two Settings sections
// (components/forge-accounts.svelte, components/github-app.svelte), so connecting in one shows in the other.
import { ConnectError } from '@connectrpc/connect';
import { settingsApi } from './api.js';
import type { GetGitHubResponse } from './gen/banda/v1/banda_pb.js';

export const github = $state<{ res?: GetGitHubResponse; error: string }>({ error: '' });

let pending: Promise<void> | undefined;
/** Loads it once for both sections; again after a change. */
export function loadGitHub() {
	pending ??= settingsApi
		.getGitHub({})
		.then((res) => void Object.assign(github, { res, error: '' }))
		.catch((e) => void (github.error = ConnectError.from(e).rawMessage))
		.finally(() => (pending = undefined));
	return pending;
}
