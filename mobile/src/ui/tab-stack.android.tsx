import { StyleSheet, View, type ScrollViewProps } from 'react-native';
import { router, Stack } from 'expo-router';
import { ExtendedFloatingActionButton, Text } from '@expo/ui/jetpack-compose';
import { createStore, useStore } from '@/state/store';
import { Glyph, Host } from './native';
import { tabOptions } from './screens';
import { color, gutter } from './theme';
import { freshPage } from './themed';

/** Room at the end of a tab's page: the button lies over it. */
export const tabEnd = { paddingBottom: 96 };

/** The tabs whose button is only its icon, as the page was scrolled down: it covers less of it then. */
const small = createStore<Record<string, boolean>>({});
let last = 0;
export const tabScroll = (title: string): ScrollViewProps => ({
	scrollEventThrottle: 32,
	onScroll: ({ nativeEvent: { contentOffset: { y } } }) => {
		const by = y - last;
		if (y > 8 && Math.abs(by) < 8) return; // a finger that rests
		last = y;
		small.set({ [title]: y > 8 && by > 0 });
	}
});

/** A tab's own stack, with the button for a new thread over it where threads are listed. */
export function TabStack({ title }: { title: string }) {
	'use no memo'; // colors
	const wide = !useStore(small, (s) => s[title]);
	return (
		<View style={styles.fill}>
			<Stack screenOptions={tabOptions()} screenLayout={freshPage}>
				<Stack.Screen name="index" options={{ title }} />
			</Stack>
			{(title === 'Threads' || title === 'Team') && (
				<Host matchContents style={styles.new}>
					<ExtendedFloatingActionButton expanded={wide} containerColor={color.primary} onClick={() => router.push('/new')}>
						<ExtendedFloatingActionButton.Icon><Glyph name="square.and.pencil" tint={color.onPrimary} label="New thread" /></ExtendedFloatingActionButton.Icon>
						<ExtendedFloatingActionButton.Text><Text color={color.onPrimary}>New thread</Text></ExtendedFloatingActionButton.Text>
					</ExtendedFloatingActionButton>
				</Host>
			)}
		</View>
	);
}

const styles = StyleSheet.create({ fill: { flex: 1 }, new: { position: 'absolute', right: gutter, bottom: gutter } });
