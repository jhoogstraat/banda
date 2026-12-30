import { createElement, useEffect, useState, type ReactNode } from 'react';
import { Appearance, StyleSheet, useColorScheme, type ColorValue } from 'react-native';

// Android has no color that is one thing in light and another in dark, for colors of our own. So everything made of
// colors is made once for each, and reading it gives the one that shows now. `freshPage` has the pages read them again.
type Styles = Parameters<typeof StyleSheet.create>[0];
const dark = () => Appearance.getColorScheme() === 'dark';

/** Only inside `themed` or `sheet`, or while rendering. */
export const pair = (light: string, onDark: string): ColorValue => (dark() ? onDark : light);

export function themed<T extends object>(make: () => T): T {
	const made: { light?: T; dark?: T } = {};
	const now = () => (made[dark() ? 'dark' : 'light'] ??= make());
	const read = {} as T;
	for (const key of Object.keys(now()) as (keyof T)[]) Object.defineProperty(read, key, { enumerable: true, get: () => now()[key] });
	return read;
}

export const sheet = <const T extends Styles>(make: () => T): T => themed(() => StyleSheet.create(make()) as T);

// The old page goes first: as it does, the router forgets the options it set, such as its title, and those of the new one with them.
function Fresh({ children }: { children: ReactNode }) {
	const now = useColorScheme();
	const [shown, setShown] = useState(now);
	useEffect(() => setShown(now), [now]);
	return shown === now && children;
}
type Page = { children: ReactNode; route: { name: string; params?: object } };
/** A terminal's page stays, as what runs in it would end: it draws what is around it anew itself. */
const stays = ({ name, params }: Page['route']) => name === 't/[id]/terminal' || (name === 'settings/[page]' && !!params && 'page' in params && params.page === 'login');
export const freshPage = ({ children, route }: Page) => (stays(route) ? (children as React.JSX.Element) : createElement(Fresh, null, children));
