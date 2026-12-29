// Where the web's paths lead in the app. Plain, checked by pages.check.ts; links.ts opens them.
import type { Href } from 'expo-router';
import type { SFSymbol } from 'expo-symbols';

type Page = { title: string; icon?: SFSymbol; group?: 'You' | 'Team' | 'This phone' };

/** The settings pages. Each is called what its section of the web's Settings, one long page there, has as its anchor. Without a group it isn't in the list. */
export const settings = {
	claude: { title: 'Claude Code', icon: 'sparkle', group: 'You' },
	accounts: { title: 'Accounts', icon: 'person.badge.key', group: 'You' },
	git: { title: 'Git identity', icon: 'signature', group: 'You' },
	defaults: { title: 'New threads', icon: 'square.and.pencil', group: 'You' },
	secrets: { title: 'Secrets', icon: 'key', group: 'You' },
	phones: { title: 'Phones', icon: 'iphone', group: 'You' },
	'github-app': { title: 'GitHub App', icon: 'app.connected.to.app.below.fill', group: 'Team' },
	'gitlab-app': { title: 'GitLab', icon: 'app.connected.to.app.below.fill', group: 'Team' },
	'team-secrets': { title: 'Team secrets', icon: 'key.horizontal', group: 'Team' },
	'workload-identity': { title: 'Workload identity', icon: 'person.text.rectangle', group: 'Team' },
	notifications: { title: 'Notifications', icon: 'bell', group: 'This phone' },
	appearance: { title: 'Appearance', icon: 'circle.lefthalf.filled', group: 'This phone' },
	login: { title: 'Log in' },
	recipes: { title: 'Recipes' }
} satisfies Record<string, Page>;
export type SettingsPage = keyof typeof settings;
export const settingsPages = Object.entries(settings) as [SettingsPage, Page][];

/** A thread's pages that open as a sheet over where I was, with their titles. */
export const sheets = {
	run: 'Run settings', fork: 'Fork', spawn: 'Sub-thread', handoff: 'Hand off', repo: 'Repository', snooze: 'Snooze', comment: 'Comment', 'pull-create': 'Pull request'
};
export type SheetPage = keyof typeof sheets;

/** How many of the open pages, the front one last, cover the page to go on from: sheets and the new thread's. */
export const covering = (pages: string[]) => pages.length - 1 - pages.findLastIndex((p) => !/^(new(\/.*)?|t\/\[id\]\/\[sheet\])$/.test(p));

/** The app's page for a path of the web's, or undefined when only the web has it. */
export function pageOf(path: string): Href | undefined {
	const [, page, query, hash = ''] = /^([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/s.exec(path)!;
	const q = new URLSearchParams(query);
	if (page === '/settings') {
		const secret = q.get('secret');
		if (secret) return { pathname: '/settings/[page]', params: { page: 'secrets', name: secret } };
		// The web has a section per forge for what the app calls accounts.
		const section = /^git(hub|lab)$/.test(hash) ? 'accounts' : hash;
		return section in settings ? `/settings/${section as SettingsPage}` : '/settings';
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
