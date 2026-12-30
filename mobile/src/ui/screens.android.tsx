import type { Stack } from 'expo-router';
import type { ComponentProps } from 'react';
import { color } from './theme';

// How pages open and what their header looks like: Material's small app bar, which the page scrolls under the edge of.
type Options = Extract<ComponentProps<typeof Stack>['screenOptions'], { title?: string }>;

const bar = (background: string): Options => ({
	headerTintColor: color.fg as string,
	headerStyle: { backgroundColor: background },
	headerTitleStyle: { fontSize: 20, fontWeight: '600', color: color.fg as string },
	headerShadowVisible: false
});

export const stackOptions = (): Options => ({ ...bar(color.bg as string), contentStyle: { backgroundColor: color.bg } });
export const tabOptions = stackOptions;

/** Material's full-screen dialog: it comes up from below, with a cross on the left and what it does on the right. */
export const modalOptions = (): Options => ({ animation: 'slide_from_bottom' });
export const sheetOptions = (): Options => ({ ...bar(color.grouped as string), animation: 'slide_from_bottom', contentStyle: { backgroundColor: color.grouped } });
