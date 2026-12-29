import { settingsApi } from '@/api/client';
import { errorText } from '@/api/error';
import { inbox, projects } from '@/state/inbox';
import { drafts, prefs } from '@/state/prefs';
import { createStore, useStore } from '@/state/store';
import { tryOptions } from '@web/options.ts';
import { branchOf } from '@web/projects.ts';
import { connectHint, defaultsOf, type Defaults } from '@web/settings.ts';

/** What a new thread runs on. A store, as the page and its repository picker are two screens. */
type Choices = Defaults & {
	repoUrl: string;
	baseBranch: string;
	tries: string;
	connect: ReturnType<typeof connectHint>;
	/** Why the person's defaults couldn't be loaded. */
	failed: string;
};

const on = (repoUrl: string) => ({ repoUrl, baseBranch: branchOf([...inbox.get().list, ...inbox.get().mentioned], repoUrl) });

/** The project the threads are filtered to, else the last one used, else the one active last. */
const usual = () => prefs.get().project || drafts.get('new.repoUrl') || (projects()[0] ?? '');

const fresh = (repo = usual()): Choices => ({
	...on(repo),
	...defaultsOf(),
	tries: tryOptions[0], // every try bills its own agent
	connect: '',
	failed: ''
});

export const choices = createStore(fresh());

export const pickRepo = (repoUrl: string) => choices.set(on(repoUrl));
export const remember = ({ repoUrl }: Choices) => drafts.set('new.repoUrl', repoUrl);
export const useChoices = () => useStore(choices, (s) => s);

/** Starts over with the person's defaults, each time the page opens. */
export async function startOver(repo?: string) {
	const start = fresh(repo);
	choices.set(start);
	// A link opened it before the inbox was there: what follows from my threads is set once, unless it was picked meanwhile.
	if (!inbox.get().ready) {
		const off = inbox.subscribe(() => {
			if (!inbox.get().ready) return;
			off();
			const now = choices.get();
			if (now.repoUrl === start.repoUrl && now.baseBranch === start.baseBranch) pickRepo(repo ?? usual());
		});
	}
	try {
		const { accounts, threadDefaults } = await settingsApi.getSettings({});
		const now = choices.get();
		const mine = Object.entries(defaultsOf(threadDefaults)) as [keyof Defaults, string][];
		// What was picked meanwhile stays.
		choices.set({ ...Object.fromEntries(mine.filter(([key]) => now[key] === start[key])), connect: connectHint(accounts) });
	} catch (e) {
		choices.set({ failed: `Couldn't load your defaults, so these are Banda's: ${errorText(e)}` });
	}
}
