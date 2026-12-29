import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewProps } from 'react-native';
import { router, Stack } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { color, space } from './theme';

/** A page that scrolls under its header. */
export const Page = ({ style, ...props }: Omit<ScrollViewProps, 'contentContainerStyle'>) => (
	<ScrollView contentInsetAdjustmentBehavior="automatic" {...props} contentContainerStyle={[styles.page, style]} />
);

/** A page whose content ends at the header instead of scrolling under it. */
export const Below = ({ children }: { children: ReactNode }) => <View style={[styles.below, { paddingTop: useHeaderHeight() }]}>{children}</View>;

/** The cross that closes a sheet. */
export const Close = () => (
	<Stack.Toolbar placement="left">
		<Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.back()} />
	</Stack.Toolbar>
);

const styles = StyleSheet.create({
	page: { paddingBottom: space.xxl },
	below: { flex: 1, backgroundColor: color.bg }
});
