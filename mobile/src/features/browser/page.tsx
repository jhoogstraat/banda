import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, Linking, StyleSheet, useColorScheme, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { WebView } from 'react-native-webview';
import type { PreviewPort } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { Bar, barIcon, barMenu, Below, color, confirm, ErrorText, Field, gutter, hairline, haptic, IconButton, LoadState, Note, Row, sheet, space, type } from '@/ui';
import { addressOf, allowed, darkCanvas, inside } from './address';

// The preview origin's cookie says which thread and port it shows, one for all web views: what it was set to last.
let shown = '';

// Says which color schemes the page supports: its root's style, and its meta tag.
const tellSchemes = `window.ReactNativeWebView.postMessage(getComputedStyle(document.documentElement).colorScheme + ' ' + (document.querySelector('meta[name="color-scheme" i]')?.content ?? '')); true`;

const label = ({ port, process }: PreviewPort) => `Port ${port}${process ? ` · ${process}` : ''}`;

/** What listens on `port`, in a web view with a browser's controls. */
export function Preview({ threadId, port, ports, onPort }: { threadId: string; port: number; ports: PreviewPort[]; onPort: (port: number) => void }) {
	const view = useRef<WebView<object>>(null);
	const [source, setSource] = useState<{ uri: string }>();
	const [life, setLife] = useState(0);
	const [origin, setOrigin] = useState(''); // the preview's
	const [at, setAt] = useState({ url: '', back: false, forward: false });
	const [draft, setDraft] = useState<string>();
	const [progress, setProgress] = useState(0);
	const [error, setError] = useState('');
	const [schemes, setSchemes] = useState('');
	const dark = useColorScheme() === 'dark';
	const focused = useIsFocused();
	const mine = `${threadId}|${port}`;
	const current = ports.find((p) => p.port === port);
	const listening = !!current;
	const address = addressOf(at.url, origin) || '/';
	const away = !!at.url && !inside(at.url, origin); // a link led to another site

	// Every load goes through a fresh link, valid for a minute, which also points the cookie back here.
	const link = async (path: string) => {
		setError('');
		try {
			return (await api.previewOpen({ threadId, port, path: path.startsWith('/') ? path : `/${path}` })).url;
		} catch (e) {
			setError(errorText(e));
		}
	};
	const go = async (to: string) => {
		if (/^https?:/i.test(to)) return setSource({ uri: to });
		const url = await link(to);
		if (!url) return;
		shown = mine;
		setOrigin(new URL(url).origin);
		setSource({ uri: url });
	};
	const reload = async () => {
		if (!source) return go('/');
		if (away) return view.current?.reload();
		const url = await link(address);
		if (!url) return;
		shown = mine;
		// In place, or Back would lead to the same page again.
		view.current?.injectJavaScript(`location.replace(${JSON.stringify(url)}); true`);
	};
	const openOutside = async (url: string) => {
		const to = inside(url, origin) ? await link(addressOf(url, origin)) : url;
		if (to) Linking.openURL(to).catch(() => setError('The browser didn’t open.')); // its own words would show the link's token
	};

	// The page may start one by itself: the app is left only when asked. Android's web view doesn't ask, it saves the file.
	const download = async (url: string) => {
		if (await confirm('Download this in the browser?', inside(url, origin) ? addressOf(url, origin) : url, 'Open the browser')) openOutside(url);
	};

	const start = useEffectEvent(reload);
	const retake = useEffectEvent(() => {
		if (source && shown !== mine) reload();
	});
	useEffect(() => {
		if (listening) start(); // also when its server is back
	}, [listening]);
	useEffect(() => {
		if (focused) retake(); // another thread's preview was opened on top of this one
	}, [focused]);

	// Android's back goes back in the page first, as in a browser.
	const { back } = at;
	useFocusEffect(
		useCallback(() => {
			if (!back) return;
			const pressed = BackHandler.addEventListener('hardwareBackPress', () => (view.current?.goBack(), true));
			return () => pressed.remove();
		}, [back])
	);

	return (
		<Below>
			{/* The app's own sideways drags must not leave the page; the left edge still does. */}
			<Stack.Screen options={{ title: current ? label(current) : `Port ${port}`, fullScreenGestureEnabled: false }} />
			<Bar placement="right">
				{(ports.length > 1 || !listening) && ports.length > 0 &&
					barMenu({ icon: 'chevron.up.chevron.down', label: 'Port', title: 'Port', groups: [ports.map((p) => ({ id: String(p.port), title: label(p), on: p.port === port, run: () => onPort(p.port) }))] })}
				<Stack.Toolbar.Button icon={barIcon('safari')} accessibilityLabel="Open in the browser" onPress={() => openOutside(at.url || `${origin}/`)} />
			</Bar>
			<Row gap={space.xs} style={styles.bar}>
				<IconButton icon="chevron.left" label="Back in the app" disabled={!at.back} onPress={() => view.current?.goBack()} />
				<IconButton icon="chevron.right" label="Forward in the app" disabled={!at.forward} onPress={() => view.current?.goForward()} />
				<Field
					value={draft ?? address}
					onChangeText={setDraft}
					onFocus={() => setDraft(address)}
					onBlur={() => setDraft(undefined)}
					onSubmitEditing={(e) => (e.nativeEvent.text === address ? reload() : go(e.nativeEvent.text))}
					accessibilityLabel="Path"
					selectTextOnFocus
					autoCapitalize="none"
					autoCorrect={false}
					spellCheck={false}
					keyboardType="url"
					returnKeyType="go"
					style={styles.address}
				/>
				<IconButton icon="arrow.clockwise" label="Reload" onPress={() => (haptic.tap(), reload())} />
			</Row>
			<View style={styles.line}>{progress < 1 && <View style={[styles.progress, { width: `${progress * 100}%` }]} />}</View>
			<ErrorText text={error} style={styles.note} />
			{!listening && <Note icon="bolt.slash" text={`Nothing listens on port ${port} anymore. The page loads again when it's back.`} style={styles.note} />}
			{source && (
				<WebView<object>
					key={life}
					ref={view}
					source={source}
					style={[styles.view, { backgroundColor: darkCanvas(schemes, dark) ? 'black' : 'white' }]}
					injectedJavaScript={tellSchemes}
					onMessage={({ nativeEvent }) => setSchemes(nativeEvent.data)}
					originWhitelist={['*']} // what isn't on it goes to the system; `allowed` stops it instead
					onShouldStartLoadWithRequest={({ url }) => allowed(url)}
					onOpenWindow={({ nativeEvent: { targetUrl } }) => {
						if (inside(targetUrl, origin)) setSource({ uri: targetUrl });
						else if (/^https?:/i.test(targetUrl)) openOutside(targetUrl);
					}}
					onNavigationStateChange={({ url, canGoBack, canGoForward }) => setAt({ url, back: canGoBack, forward: canGoForward })}
					onLoadProgress={({ nativeEvent }) => setProgress(nativeEvent.progress)}
					onLoadEnd={() => setProgress(1)}
					onFileDownload={({ nativeEvent }) => download(nativeEvent.downloadUrl)}
					renderError={(_, __, text) => (
						<View style={styles.error}>
							<LoadState error={text} retry={() => go(address)} />
						</View>
					)}
					onContentProcessDidTerminate={() => go(address)}
					onRenderProcessGone={() => (setLife((n) => n + 1), go(address))} // Android's view is dead then
					allowsInlineMediaPlayback
					setDisplayZoomControls={false}
				/>
			)}
		</Below>
	);
}

const styles = sheet(() => ({
	bar: { paddingHorizontal: space.s, paddingBottom: space.s },
	address: { ...type.code, lineHeight: undefined, flex: 1 },
	line: { height: 2, borderBottomWidth: hairline, borderColor: color.border },
	progress: { height: 2, backgroundColor: color.fg },
	note: { paddingHorizontal: gutter, paddingVertical: space.s },
	view: { flex: 1 },
	error: { ...StyleSheet.absoluteFill, backgroundColor: color.bg, justifyContent: 'center' }
}));
