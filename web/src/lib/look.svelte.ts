import { MediaQuery } from 'svelte/reactivity';
import { themeOf } from './themes';

// The mode and theme this browser shows, chosen in Settings. static/look.js reads the same keys before the app loads.
export type Mode = 'system' | 'light' | 'dark';
const keys = { mode: 'mode-watcher-mode', theme: 'mode-watcher-theme' } as const;
const stored = () => ({ mode: (localStorage.getItem(keys.mode) ?? 'dark') as Mode, theme: localStorage.getItem(keys.theme) ?? '' });
export const look = $state(stored());

export function setLook(change: Partial<typeof look>) {
	Object.assign(look, change);
	for (const k of ['mode', 'theme'] as const) localStorage.setItem(keys[k], look[k]);
}

const systemLight = new MediaQuery('(prefers-color-scheme: light)');
const mode = () => (look.mode === 'system' ? (systemLight.current ? 'light' : 'dark') : look.mode);
/** The browser's bar takes the page's background. */
export const barColor = () => themeOf(look.theme).colors[mode()];

/** Keeps the page in the chosen look, also when another tab or the system changes it. Called once, by the layout. */
export function showLook() {
	$effect(() => {
		document.documentElement.classList.toggle('dark', mode() === 'dark');
		document.documentElement.dataset.theme = look.theme;
	});
	$effect(() => {
		const sync = () => Object.assign(look, stored());
		addEventListener('storage', sync);
		return () => removeEventListener('storage', sync);
	});
}
