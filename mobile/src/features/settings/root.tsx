import { router } from 'expo-router';
import Constants from 'expo-constants';
import { session } from '@/api/session';
import { signOut } from '@/state/account';
import { inbox } from '@/state/inbox';
import { settingsPages, type SettingsPage } from '@/state/pages';
import { prefs } from '@/state/prefs';
import { github as onGitHub, gitlab as onGitLab, settings } from '@/state/settings';
import { useStore } from '@/state/store';
import { useResource } from '@/state/use-load';
import { AuthMethod, LoginState } from '@web/gen/banda/v1/banda_pb.js';
import { profileLabel } from '@web/profiles.ts';
import { confirm } from '@/ui';
import { ActRow, FormPage, GoRow, Group, Line, Problem } from '@/ui/form';

/** Everything to set: what is mine, what the team shares, and this phone. */
export function SettingsScreen() {
	const { data: res, error } = useResource(settings);
	const { data: github } = useResource(onGitHub);
	const { data: gitlab } = useResource(onGitLab);
	const { me, loginNeeded } = useStore(inbox, (s) => ({ me: s.me, loginNeeded: s.loginNeeded }));
	const { appearance, notify } = useStore(prefs, (s) => s);
	const server = useStore(session, (s) => s.current?.server ?? '');
	const claude = loginNeeded || !!res?.accounts.some((a) => a.authMethod !== AuthMethod.API_KEY && a.loginState === LoginState.LOGGED_OUT);
	const accounts =
		(!!github?.app && !github.app.error && (!github.connection || github.connection.broken)) || !!gitlab?.hosts.some((h) => h.app && !h.app.error && (!h.connection || h.connection.broken));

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
