import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { session, signIn } from '@/api/session';
import { useStore } from '@/state/store';
import { Button, Column, ErrorText, Field, Note, radius, space, Text, useCall } from '@/ui';

export function SignInScreen() {
	const { lastServer, ended } = useStore(session, (s) => s);
	const [address, setAddress] = useState(lastServer);
	const { busy, error, run } = useCall();
	const insets = useSafeAreaInsets();
	const go = () => address.trim() && run(() => signIn(address));

	return (
		<KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, { paddingTop: insets.top + 72, paddingBottom: insets.bottom + space.xl }]}>
			<Image source={require('../../../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors />
			<Column gap={space.xs}>
				<Text kind="largeTitle">Banda</Text>
				<Text tone="muted">Your team and its coding agents, in one place.</Text>
			</Column>
			{ended && <Note text="You were signed out. Sign in again to go on." icon="info.circle" />}
			<Column>
				<Text kind="sub" weight="600">
					Server
				</Text>
				<Field
					value={address}
					onChangeText={setAddress}
					placeholder="banda.example.com"
					accessibilityLabel="Server"
					autoCapitalize="none"
					autoCorrect={false}
					keyboardType="url"
					textContentType="URL"
					returnKeyType="go"
					onSubmitEditing={go}
				/>
				<Text kind="foot" tone="muted">
					The address you open Banda at in a browser.
				</Text>
			</Column>
			<ErrorText text={error} />
			<Button title="Sign in" look="filled" wide busy={busy} disabled={!address.trim()} onPress={go} />
		</KeyboardAwareScrollView>
	);
}

const styles = StyleSheet.create({
	page: { flexGrow: 1, paddingHorizontal: space.xl, gap: space.xl },
	logo: { width: 64, height: 64, borderRadius: radius.m }
});
