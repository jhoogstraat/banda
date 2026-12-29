import { router } from 'expo-router';
import Constants from 'expo-constants';
import { session } from '@/api/session';
import { signOut } from '@/state/account';
import { inbox } from '@/state/inbox';
import { settingsPages, type SettingsPage } from '@/state/pages';
import { prefs } from '@/state/prefs';
import { forges, settings } from '@/state/settings';
import { useStore } from '@/state/store';
import { useResource } from '@/state/use-load';
import { unconnected } from '@web/forge.ts';
import { AuthMethod } from '@web/gen/banda/v1/banda_pb.js';
import { profileLabel } from '@web/profiles.ts';
import { accountState } from '@web/settings.ts';
import { confirm } from '@/ui';
import { ActRow, FormPage, GoRow, Group, Line, Problem } from '@/ui/form';

/** Everything to set: what is mine, what the team shares, and this phone. */
export function SettingsScreen() {
	const { data: res, error } = useResource(settings);
	const { data: known } = useResource(forges);
	const { me, loginNeeded } = useStore(inbox, (s) => ({ me: s.me, loginNeeded: s.loginNeeded }));
	const { appearance, notify } = useStore(prefs, (s) => s);
	const server = useStore(session, (s) => s.current?.server ?? '');
	const claude = loginNeeded || !!res?.accounts.some((a) => a.authMethod !== AuthMethod.API_KEY && accountState(a).is === 'missing');
	const accounts = !!known?.forges.some(unconnected);

	const more: Partial<Record<SettingsPage, { value?: string; attention?: boolean }>> = {
		claude: { attention: claude },
		accounts: { attention: accounts },
		defaults: { value: res && profileLabel(res.threadDefaults?.profile ?? '') },
		secrets: { value: res?.secrets.length ? String(res.secrets.length) : '' },
		notifications: { value: notify ? 'On' : 'Off' },
		appearance: { value: { system: 'System', light: 'Light', dark: 'Dark' }[appearance] }
	};

	async function leave() {
		if (await confirm('Sign out of Banda?', 'Your threads go on. This phone gets no more notifications.', 'Sign out', true)) await signOut();
	}

	return (
		<FormPage>
			<Group>
				<Line title={me?.name ?? ''} note={me?.email} />
				<Problem text={error} />
			</Group>
			{(['You', 'Team', 'This phone'] as const).map((group) => (
				<Group key={group} title={group} note={group === 'Team' ? 'Shared by everyone: a change here applies to every teammate.' : undefined}>
					{settingsPages.map(([id, p]) => p.group === group && <GoRow key={id} title={p.title} icon={p.icon} onPress={() => router.push(`/settings/${id}`)} {...more[id]} />)}
				</Group>
			))}
			<Group note={`${server.replace(/^https?:\/\//, '')} · version ${Constants.expoConfig?.version ?? ''}`}>
				<ActRow title="Sign out" destructive onPress={leave} />
			</Group>
		</FormPage>
	);
}
