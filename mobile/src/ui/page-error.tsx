import { StyleSheet, View } from 'react-native';
import type { ErrorBoundaryProps } from 'expo-router';
import { errorText } from '@/api/client';
import { Button } from './button';
import { Empty } from './empty';
import { color } from './theme';

/** What a route shows when its page broke, instead of the app going down with it. The route exports it. */
export const ErrorBoundary = ({ error, retry }: ErrorBoundaryProps) => (
	<View style={styles.page}>
		<Empty icon="exclamationmark.triangle" title="This page broke" text={errorText(error)}>
			<Button title="Try again" onPress={retry} />
		</Empty>
	</View>
);

const styles = StyleSheet.create({ page: { flex: 1, justifyContent: 'center', backgroundColor: color.bg } });
