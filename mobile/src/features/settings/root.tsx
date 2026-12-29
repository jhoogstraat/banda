import { useCallback } from 'react';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Section } from '@expo/ui/swift-ui';
import Constants from 'expo-constants';
import { session } from '@/api/session';
import { signOut } from '@/state/account';
import { inbox } from '@/state/inbox';
import { prefs } from '@/state/prefs';
import { forges, loadGitHub, loadGitLab, loadSettings, settings } from '@/state/settings';
import { useStore } from '@/state/store';
import { AuthMethod, LoginState } from '@web/gen/banda/v1/banda_pb.js';
import { profileLabel } from '@web/profiles.ts';
import { confirm, type SFSymbol } from '@/ui';
import { ActRow, FormPage, GoRow, Hint, Line, Problem } from './form';

/** Everything to set: what is mine, what the team shares, and this phone. */
export function SettingsScreen() {
	const { res, error } = useStore(settings, (s) => s);
	const { github, gitlab } = useStore(forges, (s) => s);
	const { me, loginNeeded } = useStore(inbox, (s) => ({ me: s.me, loginNeeded: s.loginNeeded }));
	const { appearance, notify } = useStore(prefs, (s) => s);
	const server = useStore(session, (s) => s.current?.server ?? '');
	useFocusEffect(
		useCallback(() => {
			loadSettings();
			loadGitHub();
			loadGitLab();
		}, [])
	);
	const claude = loginNeeded || !!res?.accounts.some((a) => a.authMethod !== AuthMethod.API_KEY && a.loginState === LoginState.LOGGED_OUT);
	const accounts =
		(!!github?.app && !github.app.error && (!github.connection || github.connection.broken)) || !!gitlab?.hosts.some((h) => h.app && !h.app.error && (!h.connection || h.connection.broken));

	const go = (title: string, icon: SFSymbol, path: Href, more: { value?: string; attention?: boolean } = {}) => <GoRow title={title} icon={icon} onPress={() => router.push(path)} {...more} />;

	async function leave() {
		if (await confirm('Sign out of Banda?', 'Your threads go on. This phone gets no more notifications.', 'Sign out', true)) await signOut();
	}

	return (
		<FormPage>
			<Section>
				<Line title={me?.name ?? ''} note={me?.email} />
				<Problem text={error} />
			</Section>
			<Section title="You">
				{go('Claude Code', 'sparkle', '/settings/claude', { attention: claude })}
				{go('Accounts', 'person.badge.key', '/settings/accounts', { attention: accounts })}
				{go('Git identity', 'signature', '/settings/git')}
				{go('New threads', 'square.and.pencil', '/settings/defaults', { value: res && profileLabel(res.threadDefaults?.profile ?? '') })}
				{go('Secrets', 'key', '/settings/secrets', { value: res?.secrets.length ? String(res.secrets.length) : '' })}
				{go('Phones', 'iphone', '/settings/phones')}
			</Section>
			<Section title="Team" footer={<Hint>Shared by everyone: a change here applies to every teammate.</Hint>}>
				{go('GitHub App', 'app.connected.to.app.below.fill', '/settings/github')}
				{go('GitLab', 'app.connected.to.app.below.fill', '/settings/gitlab')}
				{go('Team secrets', 'key.horizontal', '/settings/team-secrets')}
				{go('Workload identity', 'person.text.rectangle', '/settings/identity')}
			</Section>
			<Section title="This phone">
				{go('Notifications', 'bell', '/settings/notifications', { value: notify ? 'On' : 'Off' })}
				{go('Appearance', 'circle.lefthalf.filled', '/settings/appearance', { value: { system: 'System', light: 'Light', dark: 'Dark' }[appearance] })}
			</Section>
			<Section footer={<Hint>{`${server.replace(/^https?:\/\//, '')} · version ${Constants.expoConfig?.version ?? ''}`}</Hint>}>
				<ActRow title="Sign out" destructive onPress={leave} />
			</Section>
		</FormPage>
	);
}
