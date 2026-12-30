import { useEffect } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { LoginAction } from '@web/gen/banda/v1/banda_pb.js';
import { Terminal } from '@/features/terminal';
import { settings } from '@/state/settings';
import { Below, space, Text } from '@/ui';

/** The harness's login (or logout) command in the caller's login environment. */
export function LoginScreen() {
	const { name = 'Claude Code', action: param } = useLocalSearchParams<{ name?: string; action?: string }>();
	const action: LoginAction = Number(param) === LoginAction.LOGOUT ? LoginAction.LOGOUT : LoginAction.LOGIN;
	const out = action === LoginAction.LOGOUT;
	useEffect(() => () => void settings.load(), []); // the account's row says how it went
	const scheme = useColorScheme();
	return (
		<Below>
			<Stack.Screen options={{ title: out ? `Log out of ${name}` : `Log in to ${name}` }} />
			<Text key={scheme} kind="sub" tone="muted" style={styles.hint}>
				{out ? 'Signs your account out of all your environments.' : 'Open the link shown below, sign in, and paste the code back here. Your login is shared by all your threads.'} The environment may take a few
				seconds to start.
			</Text>
			<Terminal kind={{ case: 'login', value: action }} onEnd={() => void settings.load()} />
		</Below>
	);
}

const styles = StyleSheet.create({ hint: { paddingHorizontal: space.l, paddingVertical: space.s } });
