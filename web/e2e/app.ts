// The phone app's side of its sign-in (docs/mobile.md), for the specs that act as a signed-in phone.
import { createHash, randomBytes } from 'node:crypto';
import { expect, type User } from './fixtures.ts';

export function pkce() {
	const verifier = randomBytes(32).toString('base64url');
	return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export const exchange = (api: string, code: string, verifier: string) =>
	fetch(`${api}/auth/app/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, verifier }) });

/** Signs a phone in as u, as the page /app and the app do. */
export async function signInApp(u: User, device = 'Test iPhone') {
	const { verifier, challenge } = pkce();
	const { url } = await u.users.appAuthorize({ challenge, redirect: 'banda://signin', device });
	const r = await exchange(u.api, new URL(url).searchParams.get('code')!, verifier);
	expect(r.status, await r.clone().text()).toBe(200);
	return (await r.json()) as { token: string; id: string; user: string; expires: string };
}
