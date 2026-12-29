// The team's app on a forge, for the specs that connect users through it: an API of the test's own against the fake
// forge (./forge.ts), with app Secrets of its own, as the run's other APIs share the namespace.
import type { Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { test as base, expect, kexec, kube, userHash, type Api, type Thread, type User } from './fixtures';
import { FakeForge } from './forge';
import { AutoPushState } from '../src/lib/gen/banda/v1/banda_pb.js';

/** What differs between the forges, for tests that hold for both. */
export const gitHub = {
	kind: 'github', name: 'GitHub', host: 'github.com', app: 'GitHub App', connect: '/github/connect',
	/** A user's grants: GitHub's has no scope. */
	scopes: [''],
	/** Refreshing with app credentials the forge no longer takes: its error, and what git in a pod says. */
	refusesApp: 'incorrect_client_credentials', appRefused: "GitHub refused the team's GitHub App, so your connection can't be renewed: check the app in Settings"
} as const;
export const gitLab = {
	kind: 'gitlab', name: 'GitLab', host: 'gitlab.com', app: 'GitLab application', connect: '/gitlab/connect?host=gitlab.com',
	scopes: ['api', 'write_repository'],
	refusesApp: 'invalid_client', appRefused: "the team's GitLab application for gitlab.com needs attention, so your connection can't be renewed: see GitLab in Settings"
} as const;
export type Kind = typeof gitHub | typeof gitLab;

export const permissions = { contents: 'write', metadata: 'read', pull_requests: 'write', checks: 'read', statuses: 'read', workflows: 'write' };

class World {
	/** The app's Secret. */
	readonly secret: string;
	readonly repoUrl: string; // the run's git server, for git (deploy/sandbox.Dockerfile)

	constructor(readonly on: Kind, readonly api: Api, readonly forge: FakeForge, secrets: string) {
		this.secret = on.kind === 'gitlab' ? `${secrets}${on.host}` : secrets;
		this.repoUrl = `https://${on.host}/e2e/plain.git`;
		if (on.kind === 'gitlab') this.nextApp();
	}

	/** Someone makes the application (GitLab), or another one, on the forge; returns its Secret's data, as for one made by hand. */
	nextApp(): Record<string, string> {
		if (this.on.kind === 'github')
			return this.forge.makeApp({ setup_url: `${this.api.url}/github/installed`, hook_attributes: {}, default_permissions: permissions, default_events: [] }, 'e2e', 'Organization');
		const app = { clientId: randomBytes(32).toString('hex'), clientSecret: `gloas-${randomBytes(16).toString('hex')}` };
		this.forge.gitlabApp = { ...app, redirect: `${this.api.url}/gitlab/callback`, scopes: ['api', 'write_repository'] };
		return { 'application-id': app.clientId, secret: app.clientSecret };
	}

	/** Sets the team's app up as user, as Settings does, without a browser; GitHub's is installed on e2e. */
	async setUp(user: User) {
		if (this.on.kind === 'gitlab') return this.setGitLabApp(user);
		const m = await user.settings.createGitHubApp({});
		expect((await this.post(user, m)).searchParams.get('github-app')).toBe('created');
		this.forge.installedOn.push('e2e');
	}

	setGitLabApp(user: User, replace = false) {
		const { clientId, clientSecret } = this.forge.gitlabApp!;
		return user.settings.setGitLabApp({ host: this.on.host, applicationId: clientId, secret: clientSecret, replace });
	}

	/** Posts an app's manifest to GitHub, as the Settings button does: returns where it lands. */
	post(user: User, m: { url: string; manifest: string }) {
		return this.follow(user, m.url, { method: 'POST', body: new URLSearchParams({ manifest: m.manifest }) });
	}

	/** Connects user's account, called login on the forge, with a grant for each scope. */
	async connect(user: User, login: string, outcome = 'connected') {
		this.forge.signedIn = login;
		const landed = await this.follow(user, this.api.url + this.on.connect);
		expect(landed.searchParams.get(this.on.kind)).toBe(outcome);
	}

	/** Follows a browser flow's redirects as user, with their header only on the API: returns where it lands in Banda (Settings or a thread). */
	async follow(user: User, url: string, init: RequestInit = {}) {
		for (let i = 0; i < 10; i++) {
			const own = url.startsWith(this.api.url);
			const r = await fetch(url, { ...init, redirect: 'manual', headers: own ? { 'X-Banda-User': user.id } : {} });
			init = {};
			const to = r.headers.get('location');
			if (!to) throw new Error(`${url} answered ${r.status} without a redirect: ${await r.text()}`);
			url = new URL(to, url).href;
			if (url.startsWith(this.api.url) && /^\/(settings$|t\/)/.test(new URL(url).pathname)) return new URL(url);
		}
		throw new Error('too many redirects');
	}

	/** What Settings shows user of the forge. */
	async shown(user: User) {
		return (await user.settings.getForges({})).forges.find((f) => f.host === this.on.host)!;
	}

	/** What the user's forge Secret holds (internal/sandbox ForgeSecret), decoded; empty if it is gone. */
	async stored(user: User) {
		const out = await kube('get', 'secret', `banda-forge-${userHash(`${user.id} ${this.on.host}`)}`, '--ignore-not-found', '-o', 'jsonpath={.data}');
		return Object.fromEntries(Object.entries(out ? (JSON.parse(out) as Record<string, string>) : {}).map(([k, v]) => [k, Buffer.from(v, 'base64').toString()]));
	}

	/** login's live grants, in the order users give them. */
	grants(login: string) {
		return this.on.scopes.map((scope) => this.forge.grant(login, scope)!);
	}

	/** user's thread whose agent commits, which pushes. */
	thread(user: User) {
		return user.create({ repoUrl: this.repoUrl, prompt: 'e2e: commit' });
	}

	/** What git in the pod gets for a push, or why it doesn't; it names another repository. */
	credential(t: Thread) {
		return kexec(t.pod, `printf 'protocol=https\\nhost=${this.on.host}\\npath=someone/else.git\\n\\n' | git credential fill 2>&1 || true`);
	}
}

type Fixtures = {
	forge: FakeForge;
	/** An API whose team has no app yet, on a forge where GitLab's application is made already. */
	world: (on: Kind, env?: Record<string, string>) => Promise<World>;
};

export const test = base.extend<Fixtures>({
	forge: async ({}, use) => {
		const forge = await new FakeForge().start();
		await use(forge);
		await forge.stop();
	},
	world: ({ startApi, forge }, use) =>
		use(async (on, env = {}) => {
			const secrets = `banda-${on.kind}-app-${randomBytes(3).toString('hex')}${on.kind === 'gitlab' ? '-' : ''}`;
			const api = await startApi({ TEST_FORGE_URL: forge.url, [`TEST_${on.kind.toUpperCase()}_APP_SECRET`]: secrets, PULL_REQUEST_POLL: '1s', ...env });
			return new World(on, api, forge, secrets);
		})
});

export const pushed = (t: Thread) => t.waitFor('its work to be pushed', (i) => i.autoPush === AutoPushState.PUSHED);

/** Its work can't be pushed, for a reason the chat's push line gives. */
export async function unpushable(t: Thread, why: string) {
	await t.waitFor('unpushable', (i) => i.autoPush === AutoPushState.UNAVAILABLE);
	await expect.poll(async () => (await t.of('autoPush')).at(-1)?.detail).toContain(why); // the state is stored before its event
}

export async function open(user: User, path: string) {
	const page = await user.page();
	await page.goto(path);
	return page;
}

export const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
