import { useEffect, useRef, useState } from 'react';
import { ActionSheetIOS, Platform, StyleSheet, useColorScheme, useWindowDimensions, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TerminalTarget } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { Button, color, hairline, haptic, space, terminal as themes, Text } from '@/ui';
import { Keys } from './keys';
import { controlled, Feed, Outbox } from './io';
import Xterm, { type Size, type XtermRef } from './xterm';

type Props = {
	/** A shell in a thread's environment, or the login or logout command in the caller's login environment. */
	kind: TerminalTarget['kind'];
	/** The shell exited or its stream broke. */
	onEnd?: () => void;
};

/** A terminal that fills its parent, with a row of the keys a phone's keyboard lacks. A thread's shell, or Claude's login. */
export function Terminal({ kind, onEnd }: Props) {
	const target = { kind };
	const write = (data: Uint8Array) => api.writeTerminal({ target, input: { data } });
	const xterm = useRef<XtermRef>(null);
	const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
	const { fontScale } = useWindowDimensions();
	const insets = useSafeAreaInsets();
	const keyboard = useKeyboardState((s) => (s.isVisible ? s.height : 0));
	const [ctrl, setCtrl] = useState(false);
	const [state, setState] = useState<{ ended?: boolean; error?: string; waiting?: string }>({});
	const running = useRef<AbortController>(undefined);
	const size = useRef<Size>({ cols: 80, rows: 24 });
	const [feed] = useState(() => new Feed((data) => xterm.current?.write(data)));
	const [outbox] = useState(() => new Outbox());

	const run = async () => {
		running.current?.abort();
		const mine = (running.current = new AbortController());
		setState({});
		feed.clear();
		xterm.current?.reset();
		let error = '';
		try {
			for await (const r of api.openTerminal({ target, ...size.current }, { signal: mine.signal })) {
				if (mine.signal.aborted) return;
				if (r.waiting) {
					setState({ waiting: r.waiting });
					continue;
				}
				if (r.data.length) {
					setState((s) => (s.waiting ? {} : s));
					feed.add(r.data);
				}
				if (r.exited) break;
			}
		} catch (e) {
			error = errorText(e);
		}
		if (mine.signal.aborted) return;
		running.current = undefined;
		setState({ ended: true, error });
		onEnd?.();
	};
	useEffect(() => () => running.current?.abort(), []); // the API closes the shell with its stream

	const send = (keys: string) => {
		const text = ctrl ? controlled(keys) : keys;
		if (ctrl) setCtrl(false);
		if (!running.current) return;
		outbox.send(text, write).then(
			() => setState((s) => (s.error && !s.ended ? {} : s)),
			(e) => setState((s) => (s.ended ? s : { error: errorText(e) }))
		);
	};

	return (
		<View style={[styles.page, { backgroundColor: themes[scheme].background, paddingBottom: keyboard || insets.bottom }]}>
			{!!state.waiting && (
				<Text kind="sub" tone="muted" style={styles.waiting} accessibilityLiveRegion="polite">
					{state.waiting}
				</Text>
			)}
			<View style={styles.grow}>
				<Xterm
					ref={xterm}
					theme={themes[scheme]}
					fontSize={Math.round(13 * Math.min(fontScale, 1.6))}
					onReady={async (s) => {
						size.current = s;
						// iOS dropped the web view's content while the shell went on: show again what it said.
						if (running.current) feed.replay();
						else run();
					}}
					onData={async (keys) => send(keys)}
					onSize={async (s) => {
						size.current = s;
						if (running.current) api.writeTerminal({ target, input: s }).catch(() => {}); // the shell keeps its size; the stream says if it is gone
					}}
					onLink={async (url) => linkMenu(url)}
					onText={async (text) => void Clipboard.setStringAsync(text).then(haptic.done, haptic.failed)}
					dom={{
						useExpoDOMWebView: false, // only this one opens the keyboard from focus()
						keyboardDisplayRequiresUserAction: false,
						hideKeyboardAccessoryView: true,
						scrollEnabled: false,
						contentInsetAdjustmentBehavior: 'never',
						allowsLinkPreview: false,
						style: { backgroundColor: themes[scheme].background }
					}}
				/>
			</View>
			{(state.ended || !!state.error) && (
				<View style={styles.end}>
					<Text kind="sub" tone={state.error ? 'destructive' : 'muted'} style={styles.grow} accessibilityRole={state.error ? 'alert' : undefined}>
						{state.error || 'Terminal exited.'}
					</Text>
					{state.ended && <Button small title="Reopen" onPress={run} />}
				</View>
			)}
			{!state.ended && (
				<Keys
					ctrl={ctrl}
					onCtrl={() => setCtrl(!ctrl)}
					onKey={(keys) => xterm.current?.press(keys)}
					onPaste={async () => {
						const text = await Clipboard.getStringAsync();
						if (text) xterm.current?.paste(text);
					}}
					onCopy={() => xterm.current?.readAll()}
					typing={keyboard > 0}
					onKeyboard={() => (keyboard ? xterm.current?.blur() : xterm.current?.focus())}
				/>
			)}
		</View>
	);
}

/** Opens over the app: in the background iOS would cut the stream the shell lives by, as while a code from the page is fetched for it. */
const visit = (url: string) => void WebBrowser.openBrowserAsync(url).catch(haptic.failed);

/** What the shell prints isn't trusted: the whole address shows before it opens. */
function linkMenu(url: string) {
	haptic.tap();
	if (Platform.OS !== 'ios') return visit(url);
	ActionSheetIOS.showActionSheetWithOptions({ title: url, options: ['Open in the browser', 'Copy link', 'Cancel'], cancelButtonIndex: 2 }, (i) => {
		if (i === 0) visit(url);
		if (i === 1) Clipboard.setStringAsync(url).then(haptic.done, haptic.failed);
	});
}

const styles = StyleSheet.create({
	page: { flex: 1 },
	grow: { flex: 1 },
	waiting: { paddingHorizontal: space.l, paddingVertical: space.s, borderBottomWidth: hairline, borderColor: color.border },
	end: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingVertical: space.s, borderTopWidth: hairline, borderColor: color.border }
});
