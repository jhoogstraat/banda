import Storage from 'expo-sqlite/kv-store';
import { Appearance, Platform } from 'react-native';
import type { AlertKind } from '@web/inbox.ts';
import { createStore } from './store';

// What this phone remembers, like the web's localStorage. Never a secret: those go to the keychain.
export type Prefs = {
	appearance: 'system' | 'light' | 'dark';
	/** Notify on this phone, and about what. */
	notify: boolean;
	kinds: AlertKind[];
	/** The threads list's project filter: a repo URL, `noRepo` or '' for all. */
	project: string;
	/** Shelves folded open. */
	shelves: string[];
	/** Chat: wrap long lines in diffs. */
	wrap: boolean;
	/** This phone's address for pushes, for as long as Banda may still send to it. */
	push: string;
	/** Whose drafts, seen marks and filter are kept here: server and user id. */
	person: string;
};
// On Android alerts are the app's own banners, which need no permission.
const initial: Prefs = { appearance: 'system', notify: Platform.OS === 'android', kinds: ['asks', 'mention', 'login'], project: '', shelves: ['working'], wrap: false, push: '', person: '' };

function load(): Prefs {
	try {
		return { ...initial, ...JSON.parse(Storage.getItemSync('prefs') ?? '{}') };
	} catch {
		return initial;
	}
}

const store = createStore(load());
const applyAppearance = ({ appearance }: Prefs) => Appearance.setColorScheme(appearance === 'system' ? 'unspecified' : appearance);
applyAppearance(store.get());

export const prefs = {
	...store,
	set(change: Partial<Prefs>) {
		store.set(change);
		Storage.setItemSync('prefs', JSON.stringify(store.get()));
		if (change.appearance) applyAppearance(store.get());
	}
};

/** An unsent text, kept until it is sent: a thread's composer by its id, the new-thread page as 'new'. */
export const drafts = {
	get: (id: string) => Storage.getItemSync(`draft.${id}`) ?? '',
	set: (id: string, text: string) => (text ? Storage.setItemSync(`draft.${id}`, text) : Storage.removeItemSync(`draft.${id}`))
};

/** The last event I saw of each thread; of the latest 300 threads only, or it would grow for ever. */
export const seen = {
	all: () => JSON.parse(Storage.getItemSync('seen') ?? '[]') as [string, number][],
	get: (id: string) => seen.all().find(([key]) => key === id)?.[1] ?? 0,
	set: (id: string, seq: number) => Storage.setItemSync('seen', JSON.stringify([...seen.all().filter(([key]) => key !== id), [id, seq]].slice(-300)))
};

/** `person` signed in: unless they were the last one here, forgets the drafts and what was seen. The phone's own settings stay. */
export function keepFor(person: string) {
	if (person === prefs.get().person) return;
	for (const key of Storage.getAllKeysSync()) if (/^(draft\.|seen)/.test(key)) Storage.removeItemSync(key);
	prefs.set({ person, project: '', push: '' }); // the last person's pushes ended with their session
}
