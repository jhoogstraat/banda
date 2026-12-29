// Where the web's paths lead in the app. Plain, checked by pages.check.ts; links.ts opens them.
import type { Href } from 'expo-router';

// The web's Settings is one page; here each section is a page of its own.
const sections: Record<string, Href> = {
	'': '/settings',
	claude: '/settings/claude',
	accounts: '/settings/accounts',
	github: '/settings/accounts',
	gitlab: '/settings/accounts',
	git: '/settings/git',
	defaults: '/settings/defaults',
	notifications: '/settings/notifications',
	phones: '/settings/phones',
	appearance: '/settings/appearance',
	secrets: '/settings/secrets',
	'github-app': '/settings/github',
	'gitlab-app': '/settings/gitlab',
	'team-secrets': '/settings/team-secrets',
	'workload-identity': '/settings/identity'
};

/** A thread's pages that open as a sheet over where I was, with their titles. */
export const sheets = {
	run: 'Run settings', fork: 'Fork', spawn: 'Sub-thread', handoff: 'Hand off', repo: 'Repository', snooze: 'Snooze', comment: 'Comment', 'pull-create': 'Pull request'
};

/** How many of the open pages, the front one last, cover the page to go on from: sheets and the new thread's. */
export function covering(pages: string[]) {
	const at = pages.findLastIndex((p) => !/^new(\/|$)/.test(p) && !(p.replace(/^t\/\[id\]\//, '') in sheets && p.startsWith('t/')));
	return pages.length - 1 - at;
}

/** The app's page for a path of the web's, or undefined when only the web has it. */
export function pageOf(path: string): Href | undefined {
	const [, page, query, hash = ''] = /^([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/s.exec(path)!;
	const q = new URLSearchParams(query);
	if (page === '/settings') {
		const secret = q.get('secret');
		return secret ? { pathname: '/settings/secrets', params: { name: secret } } : (sections[hash] ?? '/settings');
	}
	if (page === '/threads') return '/threads';
	if (page === '/') {
		const repo = q.get('repo');
		return repo ? { pathname: '/new', params: { repo } } : '/threads';
	}
	const thread = /^\/t\/([^/]+)$/.exec(page);
	if (thread) {
		const id = thread[1];
		const file = q.get('file');
		if (file) return { pathname: '/t/[id]/diff', params: { id, file } };
		if (/^\d+$/.test(hash)) return { pathname: '/t/[id]', params: { id, seq: hash } };
	}
	return /^\/(t|u|compare|search|decisions|team)(\/|$)/.test(page) ? (path as Href) : undefined;
}
