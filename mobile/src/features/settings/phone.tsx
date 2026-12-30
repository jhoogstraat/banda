import { useState } from 'react';
import { Linking, Platform } from 'react-native';
import { api } from '@/api/client';
import { inbox } from '@/state/inbox';
import { notify, setKinds, turnOff, turnOn } from '@/state/notify';
import { prefs, type Prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import { alertKinds } from '@web/inbox.ts';
import { sections } from '@web/sections.ts';
import { useCall } from '@/ui';
import { ActRow, FormPage, Group, Hint, PickRow, Problem, SwitchRow } from '@/ui/form';

/** What this phone tells me, and whether that works while the app is closed. */
export function NotificationsScreen() {
	const { notify: on, kinds: wanted } = useStore(prefs, (s) => s);
	const { permission, push, pushError } = useStore(notify, (s) => s);
	const expoPush = useStore(inbox, (s) => s.expoPush);
	const { running, error, run } = useCall();
	const [sent, setSent] = useState(false);
	const shown = on && permission === 'granted';
	const closed =
		Platform.OS === 'android'
			? 'Only while Banda is on screen. To get them at any time, turn on notifications in a browser signed in to Banda, on this phone or another device.'
			: push
				? 'Also while Banda is closed. These go through Expo’s push service, which can read them: what happened and the thread’s title.'
				: `Only while Banda is open. ${pushError || (expoPush ? 'To get them while it is closed, this app needs an EAS project (docs/mobile.md).' : 'To get them while it is closed, turn on EXPO_PUSH on the server (docs/mobile.md).')}`;
	return (
		<FormPage>
			<Group note={shown ? closed : sections.notifications.note}>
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
					{alertKinds.map(([kind, label, note]) => (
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
