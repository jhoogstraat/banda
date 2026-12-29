import { Stack } from 'expo-router';
import { color } from './theme';

/** A tab's own stack: a large title that shrinks into the bar while its page scrolls. */
export const TabStack = ({ title }: { title: string }) => (
	<Stack screenOptions={{ headerTintColor: color.fg as string, headerBackButtonDisplayMode: 'minimal', headerTransparent: true, headerShadowVisible: false, contentStyle: { backgroundColor: color.bg } }}>
		<Stack.Screen name="index" options={{ title, headerLargeTitle: true }} />
	</Stack>
);
