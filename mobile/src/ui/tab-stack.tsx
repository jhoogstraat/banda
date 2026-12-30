import { Stack } from 'expo-router';
import { tabOptions } from './screens';
import { freshPage } from './themed';

/** For Android, whose button for a new thread lies over a tab's page: room at its end, and what it does while it scrolls. */
export const tabEnd = {};
export const tabScroll = (_title: string) => ({});

/** A tab's own stack: a large title that shrinks into the bar while its page scrolls. */
export function TabStack({ title }: { title: string }) {
	'use no memo'; // the options hold colors
	return (
		<Stack screenOptions={tabOptions()} screenLayout={freshPage}>
			<Stack.Screen name="index" options={{ title, headerLargeTitle: true }} />
		</Stack>
	);
}
