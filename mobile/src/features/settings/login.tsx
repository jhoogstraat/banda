import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { LoginAction } from '@web/gen/banda/v1/banda_pb.js';
import { settingsApi } from '@/api/client';
import { Terminal } from '@/features/terminal';
import { loadSettings } from '@/state/settings';
import { space, Text } from '@/ui';

/** The harness's login (or logout) command in the caller's login environment. */
export function LoginScreen() {
	const { harness = 'claude', name = 'Claude Code', action: param } = useLocalSearchParams<{ harness?: string; name?: string; action?: string }>();
	const action: LoginAction = Number(param) === LoginAction.LOGOUT ? LoginAction.LOGOUT : LoginAction.LOGIN;
	const out = action === LoginAction.LOGOUT;
	const top = useHeaderHeight();
	useEffect(() => () => void loadSettings(), []); // the account's row says how it went
	return (
		<View style={[styles.page, { paddingTop: top }]}>
			<Stack.Screen options={{ title: out ? `Log out of ${name}` : `Log in to ${name}` }} />
			<Text kind="sub" tone="muted" style={styles.hint}>
				{out ? 'Signs your account out of all your environments.' : 'Open the link shown below, sign in, and paste the code back here. Your login is shared by all your threads.'} The environment may take a few
				seconds to start.
			</Text>
			<Terminal
				open={(size, signal) => settingsApi.openLoginTerminal({ harness, action, ...size }, { signal })}
				write={(data) => settingsApi.writeLoginTerminal({ harness, data })}
				resize={(cols, rows) => settingsApi.resizeLoginTerminal({ harness, cols, rows })}
				onEnd={() => void loadSettings()}
			/>
		</View>
	);
}

const styles = StyleSheet.create({ page: { flex: 1 }, hint: { paddingHorizontal: space.l, paddingVertical: space.s } });
