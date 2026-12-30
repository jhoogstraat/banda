import { defineConfig, devices } from '@playwright/test';

// Run through `mise run e2e`, which starts the API this points at (see deploy/dev.sh).
export default defineConfig({
	testDir: 'e2e',
	fullyParallel: true,
	// What only a real cluster shows (NetworkPolicies, storage classes): mise run e2e-kind.
	grepInvert: process.env.E2E_WORLD === 'kind' ? undefined : /@kind/,
	// Each test runs a few sandbox pods; the kind node has room for about 110, shared with other runs. In containers the
	// tests wait for those, which have a share of the machine only.
	workers: Number(process.env.E2E_WORKERS) || { kind: 4, fake: '50%', native: '100%' }[process.env.E2E_WORLD!],
	timeout: 180_000,
	expect: { timeout: 30_000 },
	reporter: [['list'], ['html', { open: 'never' }]],
	use: {
		...devices['Desktop Chrome'],
		baseURL: process.env.E2E_API,
		trace: { mode: 'retain-on-failure', screenshots: false, sources: false }, // the film of every test takes a tenth of a run
		screenshot: 'only-on-failure'
	},
	projects: [
		// Chromium's new headless: the default headless shell denies notifications whatever the permission. First, as its
		// waits are the longest: tests with a browser of their own would else come last, with all other workers idle. On
		// few workers, as each starts anew for the other tests.
		{ name: 'push', testMatch: 'push.spec.ts', use: { channel: 'chromium' }, workers: 3 },
		{ name: 'e2e', testIgnore: 'push.spec.ts' }
	]
});
