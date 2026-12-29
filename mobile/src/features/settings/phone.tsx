import { useState } from 'react';
import { Linking } from 'react-native';
import { api } from '@/api/client';
import { inbox } from '@/state/inbox';
import { notify, setKinds, turnOff, turnOn } from '@/state/notify';
import { prefs, type Prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import type { AlertKind } from '@web/inbox.ts';
import { useCall } from '@/ui';
import { ActRow, FormPage, Group, Hint, PickRow, Problem, SwitchRow } from '@/ui/form';

const kinds: [AlertKind, string, string][] = [
	['asks', 'My agent asks or fails', 'A permission, a plan, a question, a teammate asks to run it, or the thread failed'],
	['done', 'My agent finishes', ''],
	['mention', 'Mentions', 'Also a thread handed to me'],
	['login', 'Login needed', 'Claude Code needs me to log in again']
];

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
			<Group note={shown ? closed : 'On this phone, never for the page on screen.'}>
				<SwitchRow title="Notifications" on={shown} onChange={(v) => void run<unknown>(v ? turnOn : turnOff)} />
				{permission === 'denied' && (
					<>
						<Hint tone="warning">iOS blocks them for this app.</Hint>
						<ActRow title="Allow them in Settings" onPress={() => Linking.openSettings()} />
					</>
				)}
				{push ? <ActRow title={sent ? 'Sent: it shows in a moment' : 'Send a test notification'} busy={running === 'test'} onPress={async () => setSent(await run(() => api.pushTest({ endpoint: push }), { key: 'test' }))} /> : null}
				<Problem text={error} />
			</Group>
			{shown && (
				<Group title="Tell me when">
					{kinds.map(([kind, label, note]) => (
						<SwitchRow
							key={kind}
							title={label}
							note={note}
							on={wanted.includes(kind)}
							onChange={(v) => void run(() => setKinds(v ? [...wanted, kind] : wanted.filter((k) => k !== kind)), { always: true })}
						/>
					))}
				</Group>
			)}
		</FormPage>
	);
}

/** How the app looks on this phone. */
export function AppearanceScreen() {
	const { appearance, wrap } = useStore(prefs, (s) => s);
	return (
		<FormPage>
			<Group note="On this phone.">
				<PickRow label="Appearance" value={appearance} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} inline onPick={(v) => prefs.set({ appearance: v as Prefs['appearance'] })} />
			</Group>
			<Group note="Off, long lines scroll sideways.">
				<SwitchRow title="Wrap long lines in code" on={wrap} onChange={(v) => prefs.set({ wrap: v })} />
			</Group>
		</FormPage>
	);
}
