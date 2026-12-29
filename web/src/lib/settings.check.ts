// Run with: node web/src/lib/settings.check.ts
import assert from 'node:assert/strict';
import { AuthMethod, LoginState, PermissionMode } from './gen/banda/v1/banda_pb.js';
import { accountState, commitsBy, connectHint, defaultsOf, secretNameProblem } from './settings.ts';

const account = (authMethod: AuthMethod, apiKeySet: boolean, loginState: LoginState) => ({ harness: 'claude', authMethod, apiKeySet, loginState });
const { API_KEY, SUBSCRIPTION } = AuthMethod;
const cases = [
	[account(API_KEY, true, LoginState.LOGGED_OUT), 'ok', ''], // a key needs no login
	[account(API_KEY, false, LoginState.LOGGED_IN), 'missing', 'key'],
	[account(SUBSCRIPTION, false, LoginState.LOGGED_IN), 'ok', ''],
	[account(SUBSCRIPTION, true, LoginState.LOGGED_OUT), 'missing', 'login'],
	[account(SUBSCRIPTION, false, LoginState.UNSPECIFIED), 'unknown', 'login']
] as const;
for (const [a, is, hint] of cases) {
	assert.equal(accountState(a).is, is);
	assert.equal(connectHint([a]), hint);
}
assert.equal(connectHint([]), '');
assert.equal(connectHint([{ ...cases[1][0], harness: 'other' }]), '');

assert.deepEqual(defaultsOf(), { model: 'claude-opus-5-5', effort: 'high', permissions: 'Bypass permissions', profile: 'engineer' });
assert.equal(defaultsOf({ model: '', effort: 'max', permissionMode: PermissionMode.UNSPECIFIED, profile: 'spec' }).profile, 'spec');

for (const good of ['GIT_TOKEN', '_A1']) assert.equal(secretNameProblem(good), '');
for (const bad of ['', '1A', 'git_token', 'A-B', 'A B']) assert.ok(secretNameProblem(bad));

const git = { signInName: 'Ada', signInEmail: 'ada@example.com' };
assert.equal(commitsBy(' ', '', git), 'Ada <ada@example.com>');
assert.equal(commitsBy('Bo', 'bo@example.com', git), 'Bo <bo@example.com>');
assert.equal(commitsBy('', ''), 'Banda <banda@localhost>');
console.log('settings ok');
