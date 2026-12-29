import type { ComponentType } from 'react';
import type { SettingsPage } from '@/state/pages';
import { named } from '@/ui/named';
import { AccountsScreen, GitHubScreen, GitLabScreen } from './forges';
import { RecipesScreen, WorkloadIdentityScreen } from './identity';
import { LoginScreen } from './login';
import { AppearanceScreen, NotificationsScreen } from './phone';
import { TeamSecretsScreen } from './team';
import { ClaudeScreen, DefaultsScreen, GitIdentityScreen, PhonesScreen, SecretsScreen } from './you';

export { SettingsScreen } from './root';

const screens: Record<SettingsPage, ComponentType> = {
	claude: ClaudeScreen, accounts: AccountsScreen, git: GitIdentityScreen, defaults: DefaultsScreen, secrets: SecretsScreen, phones: PhonesScreen, 'github-app': GitHubScreen, 'gitlab-app': GitLabScreen,
	'team-secrets': TeamSecretsScreen, 'workload-identity': WorkloadIdentityScreen, notifications: NotificationsScreen, appearance: AppearanceScreen, login: LoginScreen, recipes: RecipesScreen
};
export const SettingsPageScreen = named('page', screens);
