// Signing in through the run's Dex on its OIDC API, for the specs that need a real session.
import type { Browser } from '@playwright/test';
import { expect, OIDC_API } from './fixtures.ts';

/** Opens path signed out and signs in from Banda's sign-in page through Dex's form, back on path. */
export async function signIn(browser: Browser, user: string, path = '/') {
	const page = await (await browser.newContext({ baseURL: OIDC_API })).newPage();
	await page.goto(path);
	await expect(page).toHaveURL(`${OIDC_API}/signin?next=${encodeURIComponent(path)}`);
	await expect(page.getByRole('heading', { name: 'Banda' })).toBeVisible();
	await page.getByRole('link', { name: 'Sign in with Dex' }).click();
	// Dex, in Banda's look: the password form is its only step.
	await expect(page).toHaveTitle('Banda');
	await expect(page.getByText('Sign in with your email address and password.')).toBeVisible();
	await expect(page.locator('body')).toHaveCSS('font-family', /Schibsted Grotesk Variable/);
	await page.getByLabel(/email/i).fill(`${user}@example.com`);
	await page.getByLabel(/password/i).fill('password');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(`${OIDC_API}${path}`);
	return page;
}
