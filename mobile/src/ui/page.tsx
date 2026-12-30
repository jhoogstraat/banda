import type { ReactNode } from 'react';
import { Platform, ScrollView, useColorScheme, View, type ScrollViewProps } from 'react-native';
import { router, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bar } from './bar';
import { barIcon } from './icon';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { color, sheet, space } from './theme';

/** A page that scrolls under its header. */
export const Page = ({ style, ...props }: Omit<ScrollViewProps, 'contentContainerStyle'>) => (
	<ScrollView contentInsetAdjustmentBehavior="automatic" {...props} contentContainerStyle={[{ paddingBottom: space.xxl + useEnd() }, style]} />
);

/** How much of a page's bottom is under the system's bar, for what scrolls there: iOS adds it by itself. */
export const useEnd = () => {
	const { bottom } = useSafeAreaInsets();
	return Platform.OS === 'android' ? bottom : 0;
};

/** How much of a page's top is under its header: on Android nothing is, the header is a bar of its own. */
export function useHeaderInset() {
	const height = useHeaderHeight();
	return Platform.OS === 'ios' ? height : 0;
}

/** A page whose content ends at the header instead of scrolling under it. */
export function Below({ children }: { children: ReactNode }) {
	'use no memo'; // on Android its color is another one in the dark, and a terminal's page stays when that changes
	useColorScheme();
	return <View style={[styles.below, { paddingTop: useHeaderInset() }]}>{children}</View>;
}

/** The cross that closes a sheet. */
export const Close = () => (
	<Bar placement="left">
		<Stack.Toolbar.Button icon={barIcon('xmark')} accessibilityLabel="Close" onPress={() => router.back()} />
	</Bar>
);

const styles = sheet(() => ({
	below: { flex: 1, backgroundColor: color.bg }
}));
