import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { createStore } from '@/state/store';

// The signed-in session: the server's address and this phone's token for it, in the keychain (docs/mobile.md, "Sign-in").
export type Session = { server: string; token: string; id: string; user: string; expires: string };

const key = 'banda.session';
const serverKey = 'banda.server';

function load(): Session | undefined {
	// Development: `EXPO_PUBLIC_SESSION='{"server":…,"token":…}' mise run mobile` starts signed in, without the browser.
	if (__DEV__ && process.env.EXPO_PUBLIC_SESSION) return JSON.parse(process.env.EXPO_PUBLIC_SESSION);
	try {
		const s = JSON.parse(SecureStore.getItem(key) ?? 'null') as Session | null;
		return s && new Date(s.expires) > new Date() ? s : undefined;
	} catch {
		return undefined; // an unreadable keychain entry is a signed-out phone
	}
}

export const session = createStore<{ current?: Session; lastServer: string; ended: boolean; outdated: boolean }>({
	current: load(),
	// Offered on the sign-in page.
	lastServer: SecureStore.getItem(serverKey) ?? '',
	// The server ended the session (revoked or expired): the sign-in page says so.
	ended: false,
	// The server refuses this version of the app: it asks for the update.
	outdated: false
});

export const server = () => session.get().current?.server ?? '';

/** Says later whether the session is still the same: what the API answered the last person isn't for the next one. */
export function sameSession() {
	const now = session.get().current;
	return () => now === session.get().current;
}

export const authHeaders = (): Record<string, string> => {
	const s = session.get().current;
	// The API derives the preview's address from Origin, which only browsers send by themselves.
	return s ? { Authorization: `Bearer ${s.token}`, Origin: new URL(s.server).origin } : {};
};

/** "banda.example.com" or "192.168.0.30:5173" as typed -> its URL: https, but http for addresses a certificate can't cover. */
export function serverUrl(typed: string) {
	const s = typed.trim().replace(/\/+$/, '');
	if (!s) return '';
	if (/^https?:\/\//i.test(s)) return s;
	const host = s.replace(/[:/].*$/, '');
	const local = host === 'localhost' || host.endsWith('.local') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
	return `${local ? 'http' : 'https'}://${s}`;
}

const base64url = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// iOS gives the browser's answer to the app that opened it, whatever address follows `exp:`. So in Expo Go the app names
// the one every Banda accepts, wherever it was loaded from: codes never go to an address on the internet.
const loopback = 'exp://127.0.0.1/--/signin';

// Android opens the address itself, so there it is the project's own: Metro's, which only its manifest names, or that of
// the published app, which every Banda accepts too (publishedApp in internal/api/appsession.go). createURL knows neither.
function redirectTo() {
	if (!isRunningInExpoGo()) return Linking.createURL('signin');
	if (Platform.OS === 'ios') return loopback;
	const { hostUri, extra } = Constants.expoConfig ?? {};
	return hostUri ? `exp://${hostUri}/--/signin` : `exp://u.expo.dev/${extra?.eas?.projectId}/--/signin?channel-name=production`;
}

// Android: a task of the browser's own, without Expo's activity between, so the answer brings the app to the front, and
// so does back. In the recent apps, or it ends when the person looks up a code in another app.
const tab = { useProxyActivity: false, showInRecents: true };

/** Signs in through the system's browser. False when the person closed it; throws with a sentence to show otherwise. */
export async function signIn(typed: string): Promise<boolean> {
	const url = serverUrl(typed);
	const signal = AbortSignal.timeout?.(8000);
	const [provider, exchange] = await Promise.all([
		fetch(`${url}/auth/provider`, { signal }),
		// Nothing to trade yet, so a Banda that knows the app refuses; one from before it answers with its web page.
		fetch(`${url}/auth/app/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal })
	]).catch(() => []);
	if (!provider?.ok || provider.headers.get('content-type')?.includes('html'))
		throw new Error(`No Banda answers at ${url}. Check the address, and that this phone can reach it.`);
	if (exchange.ok || exchange.status === 404 || exchange.status === 405)
		throw new Error(`The Banda at ${url} is older than this app and can’t sign it in. Whoever runs it has to update it first.`);
	const verifier = base64url(btoa(String.fromCharCode(...Crypto.getRandomBytes(32))));
	const challenge = base64url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }));
	const redirect = redirectTo();
	const next = `/app?${new URLSearchParams({ challenge, redirect, device: Device.deviceName ?? Device.modelName ?? 'Phone' })}`;
	const result = await WebBrowser.openAuthSessionAsync(`${url}/auth/login?next=${encodeURIComponent(next)}`, redirect, tab);
	if (result.type !== 'success') return false;
	const code = new URL(result.url).searchParams.get('code');
	if (!code) return false; // Cancel on Banda's page
	const res = await fetch(`${url}/auth/app/token`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ code, verifier })
	});
	if (!res.ok) throw new Error((await res.text()).trim() || 'The sign-in failed. Try again.');
	const { token, id, user, expires } = (await res.json()) as Omit<Session, 'server'>;
	const s: Session = { server: url, token, id, user, expires };
	SecureStore.setItem(key, JSON.stringify(s));
	SecureStore.setItem(serverKey, url);
	session.set({ current: s, lastServer: url, ended: false });
	return true;
}

/** Forgets the session on this phone. `ended`: the server had already ended it. Signing out by hand revokes it first (state/account.ts). */
export function forgetSession(ended = false) {
	SecureStore.deleteItemAsync(key).catch(() => {});
	session.set({ current: undefined, ended });
}
