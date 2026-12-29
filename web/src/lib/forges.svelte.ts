// The forges with the team's apps and the caller's connections, shared by the Settings sections
// (components/forge-accounts.svelte, github-app.svelte, gitlab-app.svelte), so connecting in one shows in the others.
import { afterNavigate, replaceState } from '$app/navigation';
import { page } from '$app/state';
import { confirmAction } from '#lib/components/confirm-dialog.svelte';
import { settingsApi, why } from './api.js';
import { ask } from './forge.js';
import type { Forge, GetForgesResponse } from './gen/banda/v1/banda_pb.js';

export const forges = $state<{ res?: GetForgesResponse; error: string }>({ error: '' });

let pending: Promise<void> | undefined;
/** Loads them once for all sections; again after a change. */
export function loadForges() {
	pending ??= settingsApi
		.getForges({})
		.then((res) => void Object.assign(forges, { res, error: '' }))
		.catch((e) => void (forges.error = why(e)))
		.finally(() => (pending = undefined));
	return pending;
}

/** Disconnects me from a forge, or removes the team's app on it, once confirmed. Returns what went wrong, undefined if I said no. */
export async function end(what: 'disconnect' | 'remove', { host, ...f }: Forge) {
	if (!(await confirmAction(ask[what]({ host, ...f })))) return;
	let error = '';
	await (what === 'remove' ? settingsApi.removeForgeApp({ host }) : settingsApi.disconnectForge({ host })).catch((e) => (error = why(e)));
	await loadForges();
	return error;
}

/** What a forge's redirect back to Settings says in the address: read once, and dropped from it once the router can. */
export function outcomes(...params: string[]) {
	const said = params.map((p) => page.url.searchParams.get(p) ?? '');
	afterNavigate(() => {
		if (!params.some((p) => page.url.searchParams.has(p))) return;
		const url = new URL(page.url.href);
		params.forEach((p) => url.searchParams.delete(p));
		replaceState(url, page.state);
	});
	return said;
}
