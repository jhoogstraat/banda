import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Button } from './button';
import { Icon, type SFSymbol } from './icon';
import { Text } from './text';
import { space } from './theme';

/** A page or a section with nothing in it: what belongs here and how to get it. */
export function Empty({ icon, title, text, children }: { icon?: SFSymbol; title: string; text?: string; children?: ReactNode }) {
	return (
		<View style={styles.box}>
			{icon && <Icon name={icon} size={34} tone="muted" weight="regular" />}
			<Text kind="heading" center>
				{title}
			</Text>
			{!!text && (
				<Text kind="sub" tone="muted" center>
					{text}
				</Text>
			)}
			{children && <View style={styles.action}>{children}</View>}
		</View>
	);
}

/** Loading, or why it failed with a way to try again. */
export function LoadState({ error, retry }: { error?: string; retry?: () => void }) {
	if (!error)
		return (
			<View style={styles.box} accessibilityLabel="Loading" accessible>
				<ActivityIndicator />
			</View>
		);
	return (
		<Empty icon="exclamationmark.triangle" title="This didn’t load" text={error}>
			{retry && <Button title="Try again" onPress={retry} />}
		</Empty>
	);
}

/** Around one of the above when it is all a page has: in the middle, clear of the header. */
export const Alone = ({ children }: { children: ReactNode }) => <View style={[styles.alone, { paddingTop: useHeaderHeight() }]}>{children}</View>;

const styles = StyleSheet.create({
	alone: { flex: 1, justifyContent: 'center' },
	box: { alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.s },
	action: { marginTop: space.s }
});
