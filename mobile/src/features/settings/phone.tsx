import { useState } from 'react';
import { Linking } from 'react-native';
import { Section, Text, Toggle } from '@expo/ui/swift-ui';
import { tint } from '@expo/ui/swift-ui/modifiers';
import { api } from '@/api/client';
import { inbox } from '@/state/inbox';
import { notify, setKinds, turnOff, turnOn } from '@/state/notify';
import { prefs, type Prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import type { AlertKind } from '@web/inbox.ts';
import { useCall } from '@/ui';
import { ActRow, FormPage, Hint, PickRow, Problem } from './form';

const kinds: [AlertKind, string, string][] = [
	['asks', 'My agent asks or fails', 'A permission, a plan, a question, a teammate asks to run it, or the thread failed'],
	['done', 'My agent finishes', ''],
	['mention', 'Mentions', 'Also a thread handed to me'],
	['login', 'Login needed', 'Claude Code needs me to log in again']
];
// The system's green: the page's own tint is black, which hides a switch's state in the dark.
const green = [tint('#34C759')];

/** What this phone tells me, and whether that works while the app is closed. */
export function NotificationsScreen() {
	const { notify: on, kinds: wanted } = useStore(prefs, (s) => s);
	const { permission, push, pushError } = useStore(notify, (s) => s);
	const expoPush = useStore(inbox, (s) => s.expoPush);
	const { running, error, run } = useCall();
	const [sent, setSent] = useState(false);
	const shown = on && permission === 'granted';
	const closed = push
		? 'Also while Banda is closed. These go through Expo’s push service, which can read them: what happened and the thread’s title.'
		: `Only while Banda is open. ${pushError || (expoPush ? 'To get them while it is closed, this app needs an EAS project (docs/mobile.md).' : 'To get them while it is closed, turn on EXPO_PUSH on the server (docs/mobile.md).')}`;
	return (
		<FormPage>
			<Section footer={<Hint>{shown ? closed : 'On this phone, never for the page on screen.'}</Hint>}>
				<Toggle label="Notifications" isOn={shown} modifiers={green} onIsOnChange={(v) => void run<unknown>(v ? turnOn : turnOff)} />
				{permission === 'denied' && (
					<>
						<Hint tone="warning">iOS blocks them for this app.</Hint>
						<ActRow title="Allow them in Settings" onPress={() => Linking.openSettings()} />
					</>
				)}
				{push ? <ActRow title={sent ? 'Sent: it shows in a moment' : 'Send a test notification'} busy={running === 'test'} onPress={async () => setSent(await run(() => api.pushTest({ endpoint: push }), { key: 'test' }))} /> : null}
				<Problem text={error} />
			</Section>
			{shown && (
				<Section title="Tell me when">
					{kinds.map(([kind, label, note]) => (
						<Toggle
							key={kind}
							isOn={wanted.includes(kind)}
							modifiers={green}
							onIsOnChange={(v) => void run(() => setKinds(v ? [...wanted, kind] : wanted.filter((k) => k !== kind)), { always: true })}
						>
							<Text>{label}</Text>
							{note ? <Text>{note}</Text> : null}
						</Toggle>
					))}
				</Section>
			)}
		</FormPage>
	);
}

/** How the app looks on this phone. */
export function AppearanceScreen() {
	const { appearance, wrap } = useStore(prefs, (s) => s);
	return (
		<FormPage>
			<Section footer={<Hint>On this phone.</Hint>}>
				<PickRow label="Appearance" value={appearance} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} inline onPick={(v) => prefs.set({ appearance: v as Prefs['appearance'] })} />
			</Section>
			<Section footer={<Hint>Off, long lines scroll sideways.</Hint>}>
				<Toggle label="Wrap long lines in code" isOn={wrap} modifiers={green} onIsOnChange={(v) => prefs.set({ wrap: v })} />
			</Section>
		</FormPage>
	);
}
