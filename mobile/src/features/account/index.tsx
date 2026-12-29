import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { errorText } from '@/api/client';
import { session, signIn } from '@/api/session';
import { useStore } from '@/state/store';
import { Button, ErrorText, Field, haptic, Note, space, Text } from '@/ui';

export function SignInScreen() {
	const { lastServer, ended } = useStore(session, (s) => s);
	const [address, setAddress] = useState(lastServer);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const insets = useSafeAreaInsets();

	async function go() {
		if (busy || !address.trim()) return;
		setBusy(true);
		setError('');
		try {
			if (await signIn(address)) haptic.done();
		} catch (e) {
			setError(errorText(e));
			haptic.failed();
		} finally {
			setBusy(false);
		}
	}

	return (
		<KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, { paddingTop: insets.top + 72, paddingBottom: insets.bottom + space.xl }]}>
			<Image source={require('../../../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors />
			<View style={styles.words}>
				<Text kind="largeTitle">Banda</Text>
				<Text tone="muted">Your team and its coding agents, in one place.</Text>
			</View>
			{ended && <Note text="You were signed out. Sign in again to go on." icon="info.circle" />}
			<View style={styles.form}>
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
			</View>
			<ErrorText text={error} />
			<Button title="Sign in" look="filled" wide busy={busy} disabled={!address.trim()} onPress={go} />
		</KeyboardAwareScrollView>
	);
}

const styles = StyleSheet.create({
	page: { flexGrow: 1, paddingHorizontal: space.xl, gap: space.xl },
	logo: { width: 64, height: 64, borderRadius: 15 },
	words: { gap: space.xs },
	form: { gap: space.s }
});
