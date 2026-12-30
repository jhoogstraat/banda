import type { Stack } from 'expo-router';
import type { ComponentProps } from 'react';
import { color } from './theme';

// How pages open and what their header looks like. Functions: the colors are read when they are used.
type Options = Extract<ComponentProps<typeof Stack>['screenOptions'], { title?: string }>;

export const stackOptions = (): Options => ({ headerTintColor: color.fg as string, headerBackButtonDisplayMode: 'minimal', contentStyle: { backgroundColor: color.bg }, headerShadowVisible: false });

/** A tab's first page: a large title that shrinks into the bar while the page scrolls under it. */
export const tabOptions = (): Options => ({ ...stackOptions(), headerTransparent: true });

/** What is written on a page of its own, over the others. */
export const modalOptions = (): Options => ({ presentation: 'modal' });

/** A page returns with a swipe; a sheet is for what comes back to where I was. */
export const sheetOptions = (): Options => ({
	presentation: 'formSheet', sheetGrabberVisible: true, sheetAllowedDetents: [0.6, 1], headerTransparent: false, headerStyle: { backgroundColor: color.grouped as string }, contentStyle: { backgroundColor: color.grouped }
});
