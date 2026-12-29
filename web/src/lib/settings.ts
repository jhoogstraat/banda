// What Settings knows about accounts, secrets and what a new thread starts with. Shared with the mobile app.
import { AuthMethod, LoginState, PermissionMode, type HarnessAccount, type ThreadDefaults } from './gen/banda/v1/banda_pb.js';
import { efforts, models } from './options.ts';
import { permissionLabel } from './permissions.ts';
import { profiles } from './profiles.ts';

type Account = Pick<HarnessAccount, 'authMethod' | 'apiKeySet' | 'loginState'>;

/** How an account stands: `ok`, `missing` (it can't run an agent until I do something) or not `known` yet. */
export function accountState(a: Account): { is: 'ok' | 'missing' | 'unknown'; text: string } {
	if (a.authMethod === AuthMethod.API_KEY) return a.apiKeySet ? { is: 'ok', text: 'Connected (API key)' } : { is: 'missing', text: 'No API key' };
	if (a.loginState === LoginState.LOGGED_IN) return { is: 'ok', text: 'Connected (subscription)' };
	if (a.loginState === LoginState.LOGGED_OUT) return { is: 'missing', text: 'Not logged in' };
	return { is: 'unknown', text: 'Not checked yet' };
}

/** Why Claude Code can't run for me yet: no subscription login, or the API key method without a key. A hint, not a gate. */
export function connectHint(accounts: (Account & { harness: string })[]): '' | 'login' | 'key' {
	const a = accounts.find((a) => a.harness === 'claude');
	if (!a || accountState(a).is === 'ok') return '';
	return a.authMethod === AuthMethod.API_KEY ? 'key' : 'login';
}

/** What a new thread starts with: what is set, else Banda's own, as in the API. */
export const defaultsOf = (d?: Pick<ThreadDefaults, 'model' | 'effort' | 'permissionMode' | 'profile'>) => ({
	model: d?.model || models[0],
	effort: d?.effort || efforts[2],
	permissions: permissionLabel(d?.permissionMode || PermissionMode.BYPASS),
	profile: d?.profile || profiles[0].name
});
export type Defaults = ReturnType<typeof defaultsOf>;

/** What is wrong with a secret's name; '' if nothing is. */
export const secretNameProblem = (name: string) =>
	/^[A-Z_][A-Z0-9_]*$/.test(name) ? '' : 'Names are environment variables: capital letters, digits and _, not starting with a digit.';

/** Who a commit is by: what is set, else what I signed in with. */
export const commitsBy = (name: string, email: string, git?: { signInName: string; signInEmail: string }) =>
	`${name.trim() || git?.signInName || 'Banda'} <${email.trim() || git?.signInEmail || 'banda@localhost'}>`;
