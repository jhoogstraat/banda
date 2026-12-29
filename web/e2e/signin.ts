// Signing in through the run's Dex on its OIDC API, for the specs that need a real session.
import type { Browser, Page } from '@playwright/test';
import { expect, OIDC_API, test } from './fixtures.ts';

// E2E_SCREENSHOTS=1: pictures of the sign-in pages in the test's output directory.
export const shot = (page: Page, name: string) =>
	process.env.E2E_SCREENSHOTS ? page.screenshot({ path: test.info().outputPath(`${name}.png`) }) : undefined;

/** Opens path signed out and signs in from Banda's sign-in page through Dex's form, back on path. */
export async function signIn(browser: Browser, user: string, path = '/') {
	const page = await (await browser.newContext({ baseURL: OIDC_API })).newPage();
	await page.goto(path);
	await expect(page).toHaveURL(`${OIDC_API}/signin?next=${encodeURIComponent(path)}`);
	await expect(page.getByRole('heading', { name: 'Banda' })).toBeVisible();
	await shot(page, 'signin');
	await page.getByRole('link', { name: 'Sign in with Dex' }).click();
	// Dex, in Banda's look: the password form is its only step.
	await expect(page).toHaveTitle('Banda');
	await expect(page.getByText('Sign in with your email address and password.')).toBeVisible();
	await expect(page.locator('body')).toHaveCSS('font-family', /Schibsted Grotesk Variable/);
	await page.getByLabel(/email/i).fill(`${user}@example.com`);
	await page.getByLabel(/password/i).fill('password');
	await shot(page, 'dex');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(`${OIDC_API}${path}`);
	return page;
}
