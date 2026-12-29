// Where the web's paths lead in the app. Plain, checked by pages.check.ts; links.ts opens them.
import type { Href } from 'expo-router';
// By its path: plain node runs the check, and knows no `@web`.
import { sections } from '../../../web/src/lib/sections.ts';

/** The settings pages: the sections of the web's Settings, one long page there, and two they lead to. */
export const settings = { ...sections, login: { title: 'Log in' }, recipes: { title: 'Recipes' } };
export type SettingsPage = keyof typeof settings;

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
