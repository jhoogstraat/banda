import { router } from 'expo-router';
import Constants from 'expo-constants';
import { session } from '@/api/session';
import { signOut } from '@/state/account';
import { inbox } from '@/state/inbox';
import { prefs } from '@/state/prefs';
import { forges, settings } from '@/state/settings';
import { useStore } from '@/state/store';
import { useResource } from '@/state/use-load';
import { unconnected } from '@web/forge.ts';
import { AuthMethod } from '@web/gen/banda/v1/banda_pb.js';
import { profileLabel } from '@web/profiles.ts';
import { sections, sectionsOf, teamNote, type SectionId } from '@web/sections.ts';
import { accountState } from '@web/settings.ts';
import { confirm, type SFSymbol } from '@/ui';
import { ActRow, FormPage, GoRow, Group, Line, Problem } from '@/ui/form';

const icons: Record<SectionId, SFSymbol> = {
	claude: 'sparkle', accounts: 'person.badge.key', git: 'signature', defaults: 'square.and.pencil', secrets: 'key', phones: 'iphone', 'github-app': 'app.connected.to.app.below.fill', 'gitlab-app': 'app.connected.to.app.below.fill',
	'team-secrets': 'key.horizontal', 'workload-identity': 'person.text.rectangle', notifications: 'bell', appearance: 'circle.lefthalf.filled'
};

/** Everything to set: what is mine, what the team shares, and this phone. */
export function SettingsScreen() {
	const { data: res, error } = useResource(settings);
	const { data: known } = useResource(forges);
	const { me, loginNeeded } = useStore(inbox, (s) => ({ me: s.me, loginNeeded: s.loginNeeded }));
	const { appearance, notify } = useStore(prefs, (s) => s);
	const server = useStore(session, (s) => s.current?.server ?? '');
	const claude = loginNeeded || !!res?.accounts.some((a) => a.authMethod !== AuthMethod.API_KEY && accountState(a).is === 'missing');
	const accounts = !!known?.forges.some(unconnected);

	const more: Partial<Record<SectionId, { value?: string; attention?: boolean }>> = {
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
			{(['You', 'Team', 'Here'] as const).map((group) => (
				<Group key={group} title={group === 'Here' ? 'This phone' : group} note={group === 'Team' ? teamNote : undefined}>
					{sectionsOf(group).map((id) => <GoRow key={id} title={sections[id].title} icon={icons[id]} onPress={() => router.push(`/settings/${id}`)} {...more[id]} />)}
				</Group>
			))}
			<Group note={`${server.replace(/^https?:\/\//, '')} · version ${Constants.expoConfig?.version ?? ''}`}>
				<ActRow title="Sign out" destructive onPress={leave} />
			</Group>
		</FormPage>
	);
}
