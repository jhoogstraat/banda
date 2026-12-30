// The e2e harness: `mise run e2e` starts a world of its own (see e2e() in deploy/dev.sh) and passes
// it in E2E_* variables. Every test gets its own users, so tests run in parallel and never see each
// other's threads, settings or volumes.
//
// The helpers. An RPC that several specs call has one here, so that a change of the contract is made here only.
//   u.ready(req)          a thread after its first turn; u.create(req) doesn't wait
//   u.seed({ status, prompt, … })   a finished thread that nobody runs, in no time: for what only looks at threads
//   u.race(tries, req)    threads started together
//   u.login(action)       the login terminal's output; u.inbox(), u.team(): the live lists (see list)
//   u.subscription(), u.apiKey(), u.defaults(d)   how their Claude Code and new threads run
//   t.as(u)               the thread as someone else: who calls is always the thread's own user
//   t.say(text)           send, then wait for a turn to end; t.send(text) only posts, asking the agent if it says @agent
//   t.asks(prompt)        send, then the id of the permission request it leads to; t.answer(id, decision, more)
//   t.request(text)       a teammate's turn request: its seq; t.resolve(seq, approve, note)
//   t.update({ mode, model, effort, profile, permissionMode, trusted, teamIdentity, title })
//   t.settle(on), t.snooze(), t.read(), t.interrupt(), t.wake(), t.offer(u, note), t.takeOver(), t.decline()
//   t.fork(req), t.spawn(req), t.spawns(args)   the thread started: by a person, or by its agent over MCP
//   t.holding(name)       waits for an e2e-hold:<name>; t.release(name) ends it
//   t.open(options)       the thread's page in a browser; composer(page), menu(page, item), pickRepo(page), iphone
//   settled(page)         waits until a page has loaded what it shows
//   refused(call, why)    the call fails for that reason (a code or part of the message), not for any other
//   e2eCmd(command)       the directive for a command of the test's choosing, after e2e-ask
//   getPod(name), runnerToken(pod)
import { test as base, devices, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { create, toJsonString, type MessageInitShape } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { openSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import {
	AuthMethod,
	CreateThreadsRequestSchema,
	EventSchema,
	ForkRequestSchema,
	LoginAction,
	MessageSchema,
	PermissionAnswerRequestSchema,
	PermissionDecision,
	PermissionMode,
	SettingsService,
	Status,
	ThreadDefaultsSchema,
	Mode,
	ThreadService,
	UserService,
	type Event,
	type Thread as ThreadInfo
} from '../src/lib/gen/banda/v1/banda_pb.js';
import { merge } from '../src/lib/inbox.ts';
import { contract } from '../src/lib/contract.ts';
import * as cluster from './cluster.ts';
import { freePort } from './ports.ts';

export { expect, freePort, LoginAction, Mode, PermissionDecision, PermissionMode, Status };
/** What Banda's own clients send with every call; for the specs that call without them. */
export const contractHeader = Object.fromEntries([contract]);
export const API = env('E2E_API');
export const OIDC_API = env('E2E_OIDC_API');
export const NAMESPACE = env('E2E_NAMESPACE');
const RUN = env('E2E_RUN');
export const DB = env('E2E_DB');
export const API_LOG = env('E2E_LOG');
const DIR = env('E2E_DIR');
const CONTEXT = env('KUBE_CONTEXT');
/** The host as sandboxes see it, where the run's APIs listen (host_ip in deploy/dev.sh). */
export const HOST = env('E2E_HOST');

function env(name: string): string {
	const v = process.env[name];
	if (!v) throw new Error(`${name} is not set: run the suite with \`mise run e2e\``);
	return v;
}

// The run's git server (see deploy/dev.sh) serves the fixture repos from deploy/sandbox.Dockerfile:
// plain, setup-fails, setup-bg, setup-hold, profiles (it overrides the spec profile's text) and readonly
// (plain, refusing pushes).
export const repo = (name = 'plain') => `git://e2e-git/${name}.git`;

const run = (cmd: string, args: string[], input?: string, timeout = 0) =>
	new Promise<string>((resolve, reject) => {
		const p = execFile(cmd, args, { maxBuffer: 64 << 20, timeout }, (err, stdout, stderr) =>
			err ? reject(new Error(`${cmd} ${args.join(' ')}: ${stderr || err.message}`)) : resolve(stdout)
		);
		if (input !== undefined) p.stdin!.end(input);
	});

/** kubectl in the namespace. Only for facts no API exposes. */
export const kubeIn = (ns: string, ...args: string[]) => run('kubectl', ['--context', CONTEXT, '-n', ns, ...args]);
/** kubectl in the run's namespace. */
export const kube = (...args: string[]) => kubeIn(NAMESPACE, ...args);
/** Creates an object, in the run's namespace if it has one. */
export const kubeApply = (object: object) => run('kubectl', ['--context', CONTEXT, '-n', NAMESPACE, 'apply', '-f', '-'], JSON.stringify(object));
/**
 * Runs a shell command in a pod of the run's namespace, or of ns, in its home. Paths go by the pod's variables ($HOME,
 * $BANDA_ID_TOKEN_DIR), as on a Mac a pod's folders aren't where its spec mounts them (deploy/fakekube/node_darwin.go).
 */
export const kexec = async (pod: string, command: string, ns = NAMESPACE) =>
	(await cluster.exec(ns, pod, command)) ?? kubeIn(ns, 'exec', pod, '--', 'sh', '-c', command);
/** Whether the object exists in the run's namespace. */
export async function exists(kind: string, name: string) {
	const o = await cluster.read(NAMESPACE, kind, name);
	return o === undefined ? (await kube('get', kind, name, '--ignore-not-found', '-o', 'name')).trim() !== '' : !!o;
}
const pools = new Map<string, pg.Pool>();
const asText = { getTypeParser: () => (v: unknown) => v }; // values as Postgres writes them
/** A query on the run's database, rows as lines of |-separated values, as psql -tA has them. Only for facts no API exposes. */
export async function sql(query: string, db = DB): Promise<string> {
	// Few connections and not for long: a test may drop the database, which ends them.
	if (!pools.has(db)) pools.set(db, new pg.Pool({ connectionString: `${env('E2E_PG')}/${db}`, max: 2, idleTimeoutMillis: 1000, allowExitOnIdle: true }).on('error', () => {}));
	const results = [await pools.get(db)!.query({ text: query, rowMode: 'array', types: asText as never })].flat() as unknown as { rows: (string | null)[][] }[];
	return results.flatMap((r) => r.rows.map((row) => row.map((v) => v ?? '').join('|'))).join('\n').trim();
}

/** A pod as Kubernetes has it. */
export const getPod = async (name: string, ns = NAMESPACE) => (await cluster.read(ns, 'pod', name)) ?? JSON.parse(await kubeIn(ns, 'get', 'pod', name, '-o', 'json'));
/** The runner token of a thread's or login environment's pod. */
export const runnerToken = (pod: string, ns = NAMESPACE) => kexec(pod, 'printf %s "$BANDA_RUNNER_TOKEN"', ns);

/** The name suffix of the sandbox, volume and secrets of a user's own objects (see internal/sandbox). */
export const userHash = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16);

/** Polls fn until it returns something truthy, quickly at first or at every ms; fails with what() if it doesn't within timeout. */
export async function until<T>(fn: () => Promise<T | undefined | false>, what: () => string | Promise<string>, timeout = 60_000, every = 0): Promise<T> {
	const end = Date.now() + timeout;
	for (let pause = every || 20; ; pause = every || Math.min(pause * 1.3, 200)) {
		const v = await fn().catch(() => undefined);
		if (v) return v;
		if (Date.now() > end) throw new Error(`timed out after ${timeout / 1000}s: ${await what()}`);
		await new Promise((r) => setTimeout(r, pause));
	}
}

/** JSON of a message: a seq is a bigint, which JSON.stringify refuses. */
export const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x)) ?? '';

/** Reads a server stream in the background: got holds what it sent so far. */
export function listen<T>(open: (signal: AbortSignal) => AsyncIterable<T>) {
	const ac = new AbortController();
	const got: T[] = [];
	let error: unknown;
	let ended = '';
	void (async () => {
		try {
			for await (const m of open(ac.signal)) got.push(m);
			ended = 'ok';
		} catch (e) {
			if (!ac.signal.aborted) ended = String((error = e));
		}
	})();
	return {
		got,
		stop: () => ac.abort(),
		/** How the API ended it: 'ok' or its error; '' while it is open. */
		ended: () => ended,
		/** The first message so far or to come that matches ok. */
		until: (ok: (m: T) => unknown, what: string, timeout = 30_000) =>
			until(
				async () => got.find(ok),
				() => `${what}: ${got.length} messages, the last ${json(got.at(-1)).slice(0, 1000)}${error ? `, then ${error}` : ''}`,
				timeout
			)
	};
}

/** Everything a server stream sends within ms, or its error. */
export async function collect<T>(open: (signal: AbortSignal) => AsyncIterable<T>, ms = 4000): Promise<T[]> {
	const got: T[] = [];
	const signal = AbortSignal.timeout(ms);
	try {
		for await (const m of open(signal)) got.push(m);
	} catch (e) {
		if (!signal.aborted) throw e;
	}
	return got;
}

/** One line per event, for failure messages. */
export const describe = (events: Event[]) =>
	events.map((e) => toJsonString(EventSchema, e).slice(0, 300)).join('\n');

export type User = ReturnType<typeof newUser>;

/** The events of a finished first turn. */
const firstTurn = (owner: string, prompt: string): MessageInitShape<typeof EventSchema>[] => [
	{ actor: owner, kind: { case: 'message', value: { text: prompt } } },
	{ actor: 'agent', kind: { case: 'agentText', value: { text: 'Created hello1.txt with claude-opus-5-6 · high' } } },
	{ actor: 'agent', kind: { case: 'turnEnded', value: { durationMs: 1000n, costUsd: 0.01, prompts: 1 } } },
	{ actor: 'system', kind: { case: 'statusChanged', value: { status: Status.AWAITING_INPUT } } }
];

function newUser(id: string, browser: () => Promise<Browser>, api = API, db = DB) {
	const as: Interceptor = (next) => async (req) => {
		req.header.set('X-Banda-User', id);
		req.header.set(...contract);
		try {
			return await next(req);
		} catch (e) {
			// Say which call failed, and why underneath (a bare "[unknown]" is a network error).
			if (e instanceof Error) e.message += ` (${req.method.name} as ${id}${e.cause ? `: ${e.cause}` : ''})`;
			throw e;
		}
	};
	const transport = createConnectTransport({ baseUrl: api, interceptors: [as] });
	let context: Promise<BrowserContext> | undefined;
	const user = {
		id,
		api,
		db,
		threads: createClient(ThreadService, transport),
		settings: createClient(SettingsService, transport),
		users: createClient(UserService, transport),
		/** Starts a thread on the plain repo unless told otherwise. */
		async create(req: MessageInitShape<typeof CreateThreadsRequestSchema> = {}) {
			const r = await user.threads.createThreads({ repoUrl: repo(), baseBranch: 'main', prompt: 'e2e', ...req });
			return user.thread(r.threads[0].id);
		},
		/** Starts a thread and waits for its first turn to end. */
		async ready(req?: MessageInitShape<typeof CreateThreadsRequestSchema>) {
			const t = await user.create(req);
			await t.waitForStatus(Status.AWAITING_INPUT);
			return t;
		},
		/**
		 * A finished thread straight into the database, with no pod: it shows, takes posts and changes hands, but runs no
		 * turn (a suspended one wakes for real). events replace its first turn; columns are of the table threads.
		 * Only for a state that another test reaches with a real agent. Everything here knows the schema, nothing else does.
		 */
		async seed({ prompt = 'e2e', events = firstTurn(id, prompt), ...columns }: { prompt?: string; events?: MessageInitShape<typeof EventSchema>[]; [column: string]: unknown } = {}) {
			const threadId = Array.from(randomBytes(26), (b) => String.fromCharCode(97 + (b % 26))).join('');
			const now = Date.now() - events.length;
			const bodies = events.map((e, i) =>
				toJsonString(EventSchema, create(EventSchema, { threadId, seq: BigInt(i + 1), time: timestampFromDate(new Date(now + i)), ...e }))
			);
			const row = {
				id: threadId, owner_id: id, title: prompt.split('\n')[0], repo_url: repo(), base_branch: 'main', branch: `banda/${threadId}`, model: 'claude-opus-5-6',
				effort: 'high', status: 'awaiting_input', mode: 'agent', last_seq: events.length, ...columns
			};
			const text = (v: unknown) => `$seed$${v}$seed$`;
			await sql(
				`INSERT INTO users (id, name) VALUES (${text(id)}, ${text(id)}) ON CONFLICT DO NOTHING;
				 INSERT INTO threads (${Object.keys(row)}) VALUES (${Object.values(row).map(text)});
				 INSERT INTO events (thread_id, seq, body) SELECT '${threadId}', n, e FROM unnest(ARRAY[${bodies.map(text)}]::jsonb[]) WITH ORDINALITY x(e, n)`,
				db
			);
			return user.thread(threadId);
		},
		/** Threads started together on one prompt, one per try. */
		async race(tries: NonNullable<MessageInitShape<typeof CreateThreadsRequestSchema>['tries']>, req: MessageInitShape<typeof CreateThreadsRequestSchema> = {}) {
			const { threads } = await user.threads.createThreads({ repoUrl: repo(), baseBranch: 'main', prompt: 'e2e: race', tries, ...req });
			return threads.map((t) => user.thread(t.id));
		},
		/** A thread as this user sees it. */
		thread: (threadId: string) => new Thread(user, threadId),
		/** Runs Claude Code on an API key: only then may teammates request turns or be trusted. */
		async apiKey() {
			await user.settings.setAuthMethod({ harness: 'claude', authMethod: AuthMethod.API_KEY, apiKey: 'key-e2e' });
			return user;
		},
		/** Runs Claude Code on their Claude subscription, as everyone does at first: only they run the agent then. */
		subscription: () => user.settings.setAuthMethod({ harness: 'claude', authMethod: AuthMethod.SUBSCRIPTION }),
		/** The settings of their new threads that name none. */
		defaults: (d: MessageInitShape<typeof ThreadDefaultsSchema>) => user.settings.updateMe({ threadDefaults: d }),
		/** Their live lists: what the sidebar shows, and the team board. */
		inbox: () => user.list(false),
		team: () => user.list(true),
		list(team: boolean) {
			const l = listen((signal) => user.threads.watchThreads({ team }, { signal }));
			/** The list as a page has it: what the stream sent so far, put together. */
			const now = () => ({
				threads: l.got.reduce(merge, [] as ThreadInfo[]),
				decisions: l.got.findLast((r) => r.decisions)?.decisions?.decisions ?? []
			});
			return {
				...l,
				now,
				/** Waits until the list, once it came, is as wanted. */
				async until(ok: (l: ReturnType<typeof now>) => unknown, what: string, timeout = 30_000) {
					await l.until((r) => r.all, `the first list, for ${what}`, timeout);
					await until(async () => ok(now()) || undefined, () => `${what}: ${json(now()).slice(0, 2000)}`, timeout);
				}
			};
		},
		/** Runs a login or logout in the login environment and returns the terminal's output. */
		login: (action = LoginAction.LOGIN, timeout?: number) =>
			user.terminal((signal) => user.threads.openTerminal({ target: { kind: { case: 'login', value: action } }, cols: 80, rows: 24 }, { signal }), timeout),
		/** POST /files: the response, its JSON is the attachment. */
		upload: (name: string, type: string, body: Uint8Array | string) =>
			fetch(`${api}/files?name=${encodeURIComponent(name)}`, {
				method: 'POST',
				// No type: none at all, so the API goes by the name.
				headers: { ...(type && { 'Content-Type': type }), 'X-Banda-User': id },
				body: typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body)
			}),
		/** Uploads and returns the attachment id. */
		async attach(name: string, type: string, body: Uint8Array | string) {
			const r = await user.upload(name, type, body);
			expect(r.status, await r.clone().text()).toBe(200);
			return ((await r.json()) as { id: string }).id;
		},
		/**
		 * A browser tab signed in as this user (dev auth). Tabs share one context per user (its
		 * page.context().setOffline() cuts them all off); options, e.g. devices['iPhone 13'], get a context of their own.
		 */
		async page(options?: BrowserContextOptions): Promise<Page> {
			const open = () => browser().then((b) => b.newContext({ ...options, baseURL: api, extraHTTPHeaders: { 'X-Banda-User': id } }));
			if (options) return (await open()).newPage();
			context ??= open();
			return (await context).newPage();
		},
		/** Collects a terminal's output until it exits (with a command) or timeout. */
		async terminal(open: (signal: AbortSignal) => AsyncIterable<{ data: Uint8Array; exited: boolean }>, timeout = 60_000) {
			const signal = AbortSignal.timeout(timeout);
			let out = '';
			try {
				for await (const r of open(signal)) {
					out += Buffer.from(r.data).toString();
					if (r.exited) break;
				}
			} catch (e) {
				if (!signal.aborted) throw e;
			}
			return out;
		}
	};
	return user;
}

type Update = Partial<Pick<ThreadInfo, 'title' | 'mode' | 'model' | 'effort' | 'profile' | 'permissionMode' | 'trusted' | 'teamIdentity'>>;

/** A thread as one user sees it, and what they do with it. */
export class Thread {
	/** Everything WatchThread sent since watch(). */
	readonly seen: Event[] = [];
	private watching?: AbortController;
	private woken: (() => void)[] = [];

	constructor(
		readonly user: User,
		readonly id: string
	) {}

	/** The same thread as another user sees it. */
	as(user: User) {
		return user.thread(this.id);
	}

	get = (): Promise<ThreadInfo> => this.user.threads.getThread({ threadId: this.id });

	/** Polls GetThread until ok; the failure says what the thread was doing. */
	async waitFor(what: string, ok: (t: ThreadInfo) => boolean, timeout = 90_000): Promise<ThreadInfo> {
		let last: ThreadInfo | undefined;
		return until(
			async () => {
				last = await this.get();
				return ok(last) ? last : undefined;
			},
			async () => `thread ${this.id} ${what}; it is ${Status[last?.status ?? 0]}, its last events:\n${describe((await this.events()).slice(-15))}`,
			timeout
		);
	}

	waitForStatus(status: Status, timeout?: number) {
		return this.waitFor(`to be ${Status[status]}`, (t) => t.status === status, timeout);
	}

	/** Waits until the thread's agent finished a turn that started after this call. */
	async turn(send: () => Promise<unknown>, timeout = 90_000) {
		const last = async () => (await this.history(1))[0]?.seq ?? 0n;
		const before = await last();
		await send();
		await until(
			async () => (await this.history(500)).some((e) => e.seq > before && e.kind.case === 'turnEnded'),
			async () => `no turn ended in thread ${this.id}:\n${describe((await this.events()).slice(-15))}`,
			timeout
		);
		return this.waitForStatus(Status.AWAITING_INPUT);
	}

	/** Posts text and waits for a turn to end. */
	say(text: string, message?: MessageInitShape<typeof MessageSchema>, timeout?: number) {
		return this.turn(() => this.send(text, message), timeout);
	}

	/** The latest stored events, long outputs cut. */
	private async history(limit: number) {
		return (await this.user.threads.history({ threadId: this.id, beforeSeq: BigInt(Number.MAX_SAFE_INTEGER), limit })).events;
	}

	/** Subscribes to WatchThread (stored events first, then live ones, ephemeral ones included) into seen. */
	watch() {
		if (this.watching) return;
		this.watching = new AbortController();
		const signal = this.watching.signal;
		void (async () => {
			try {
				for await (const r of this.user.threads.watchThread({ threadId: this.id }, { signal })) {
					if (!r.event) continue; // a keepalive
					this.seen.push(r.event);
					this.woken.splice(0).forEach((w) => w());
				}
			} catch {
				// aborted, or the API went away: waitForEvent times out with what it saw
			}
		})();
	}

	unwatch() {
		this.watching?.abort();
		this.watching = undefined;
	}

	/** Waits for a watched event (stored or ephemeral) matching ok; starts watching if needed. */
	async waitForEvent(ok: (e: Event) => boolean, what = 'the event', timeout = 60_000): Promise<Event> {
		this.watch();
		const end = Date.now() + timeout;
		for (;;) {
			const e = this.seen.find(ok);
			if (e) return e;
			if (Date.now() > end)
				throw new Error(`thread ${this.id}: no ${what} within ${timeout / 1000}s; saw:\n${describe(this.seen.slice(-15))}`);
			await new Promise<void>((r) => {
				this.woken.push(r);
				setTimeout(r, 500);
			});
		}
	}

	/** All stored events, in full (History). */
	async events(): Promise<Event[]> {
		const all: Event[] = [];
		let before = BigInt(Number.MAX_SAFE_INTEGER);
		for (;;) {
			const { events } = await this.user.threads.history({ threadId: this.id, beforeSeq: before, limit: 1000, full: true });
			all.unshift(...events);
			if (events.length < 1000) return all;
			before = events[0].seq;
		}
	}

	/** The stored events of one kind, e.g. of('toolCall'). */
	async of<K extends Event['kind']['case']>(kind: K) {
		return (await this.events()).filter((e) => e.kind.case === kind).map((e) => e.kind.value as Extract<Event['kind'], { case: K }>['value']);
	}

	/** The agent's latest text (the fake names its model and effort in it). */
	async reply() {
		return (await this.of('agentText')).at(-1)?.text ?? '';
	}

	/** Posts text, as the web does: @agent in it asks the agent. */
	send(text: string, message: MessageInitShape<typeof MessageSchema> = {}) {
		return this.user.threads.sendMessage({ threadId: this.id, message: create(MessageSchema, { text, mentionsAgent: /@agent\b/.test(text), ...message }) });
	}

	/** Posts text and waits for the agent's permission request (or question, or plan); returns its id. */
	async asks(text: string) {
		await this.send(text);
		await this.waitFor('to ask for permission', (i) => i.permissionPending);
		return (await this.of('permissionRequested')).at(-1)!.id;
	}

	/** Answers a permission request; more: the note, the mode a plan is approved in, answers, a rule or an edited input. */
	answer(requestId: string, decision: PermissionDecision, more: Omit<MessageInitShape<typeof PermissionAnswerRequestSchema>, 'threadId' | 'requestId' | 'decision' | '$typeName'> = {}) {
		return this.user.threads.permissionAnswer({ threadId: this.id, requestId, decision, ...more });
	}

	/** A teammate asks the agent in a thread on an API key; returns the seq of the turn request. */
	async request(text: string, message?: MessageInitShape<typeof MessageSchema>) {
		const waiting = (await this.get()).turnRequests;
		await this.send(text, message);
		await this.waitFor('to have the turn request', (i) => i.turnRequests > waiting);
		return (await this.events()).filter((e) => e.kind.case === 'turnRequest').at(-1)!.seq;
	}

	/** Changes how the thread runs. */
	update = (change: Update) => this.user.threads.updateThread({ threadId: this.id, ...change });

	/** Snoozes the thread for good; its owner's snooze suspends its environment. */
	snooze = () => this.user.threads.setView({ threadId: this.id, snoozedUntil: timestampFromDate(new Date('2099-01-01')) });
	settle = (settled = true) => this.user.threads.setView({ threadId: this.id, settled });
	read = () => this.user.threads.setView({ threadId: this.id, read: true });
	interrupt = () => this.user.threads.interrupt({ threadId: this.id });
	/** Starts a paused environment without a prompt, a deleted one afresh. */
	wake = () => this.user.threads.wake({ threadId: this.id });
	/** Offers the thread to someone; they take it over or decline, and the owner withdraws with decline too. */
	offer = (to: { id: string }, note = '') => this.user.threads.handoffOffer({ threadId: this.id, toUserId: to.id, note });
	takeOver = () => this.user.threads.handoffAnswer({ threadId: this.id, accept: true });
	decline = () => this.user.threads.handoffAnswer({ threadId: this.id });
	/** Approves or declines a turn request. */
	resolve = (requestSeq: bigint, approve: boolean, note = '') => this.user.threads.resolveTurn({ threadId: this.id, requestSeq, approve, note });

	/** Forks the thread, as this user's own. */
	async fork(req: Omit<MessageInitShape<typeof ForkRequestSchema>, 'threadId' | '$typeName'> = {}) {
		return this.user.thread((await this.user.threads.fork({ threadId: this.id, ...req })).threads[0].id);
	}

	/** Starts a sub-thread, as this user's own. */
	async spawn(req: MessageInitShape<typeof CreateThreadsRequestSchema> = {}) {
		return this.user.thread((await this.user.threads.createThreads({ parentId: this.id, prompt: 'e2e', ...req })).threads[0].id);
	}

	/** Starts a sub-thread as the thread's agent does (create_thread). */
	async spawns(args: object = {}) {
		const out = await this.mcp('create_thread', { prompt: 'e2e', ...args });
		const id = out.match(/thread_id[^a-z0-9]+([a-z0-9]{26})/)?.[1];
		if (!id) throw new Error(`create_thread started no thread: ${out}`);
		return this.user.thread(id);
	}

	/** Its sub-threads. */
	async children() {
		return (await this.user.threads.listThreads({ parentId: this.id })).threads;
	}

	/** The thread's page, once its header shows the thread. */
	async open(options?: BrowserContextOptions) {
		const page = await this.user.page(options);
		await page.goto(`/t/${this.id}`);
		await expect(page.getByRole('heading', { name: (await this.get()).title, exact: true })).toBeVisible();
		return page;
	}

	/** What the thread's work changed, once it holds text. */
	diff(text = '') {
		const read = () => this.user.threads.getDiff({ threadId: this.id });
		return until(
			async () => {
				const res = await read();
				return res.diff.includes(text) && res;
			},
			async () => `"${text}" in the diff of thread ${this.id}:\n${(await read()).diff.slice(-2000)}`,
			30_000
		).then((r) => r.diff);
	}

	/** Waits until the thread's pod runs and isn't terminating. It may not exist yet: expect.poll gives up when kubectl
	 *  says NotFound, so this polls with until. */
	podRunning(timeout = 120_000) {
		const phase = () => kube('get', 'pod', this.pod, '--ignore-not-found', '-o', 'jsonpath={.status.phase}{.metadata.deletionTimestamp}');
		return until(async () => (await phase()) === 'Running', async () => `pod ${this.pod} to run, is ${(await phase()) || 'absent'}`, timeout);
	}

	/** How often its container was restarted. Read last: until then a crash loop had the whole test to show. */
	restarts = async () => Number(await kube('get', 'pod', this.pod, '-o', 'jsonpath={.status.containerStatuses[0].restartCount}'));

	/** Waits until the thread's pod is gone (suspended or deleted). */
	podGone() {
		return kube('wait', '--for=delete', `pod/${this.pod}`, '--timeout=90s');
	}

	/** Runs command in the thread's terminal and returns its output. */
	terminal(command: string, timeout?: number) {
		return this.user.terminal((signal) => this.user.threads.openTerminal({ target: { kind: { case: 'threadId', value: this.id } }, cols: 80, rows: 24, command }, { signal }), timeout);
	}

	/** Waits until the fake agent holds a turn (e2e-hold:<name>); its pod may take a while. */
	holding(name: string) {
		return until(async () => (await this.of('agentText')).some((a) => a.text === `Holding ${name}`), () => `thread ${this.id} to hold ${name}`, 120_000);
	}

	/** Ends an e2e-hold:<name> of the fake agent (see deploy/fake-claude). */
	release(name: string) {
		return kexec(this.pod, `mkdir -p ~/e2e-release && touch ~/e2e-release/${name}`);
	}

	get pod() {
		return `t-${this.id}`;
	}

	/** What reached the agent with e2e-echo (see deploy/fake-claude), oldest first. */
	async prompts() {
		return (await this.of('agentText')).filter((a) => a.text.startsWith('Received: ')).map((a) => a.text.slice(10));
	}

	/** Runs another runner in its pod, with the pod's environment (and so its token) and env: what it says until it exits, within 15 s. */
	otherRunner = (env = '') =>
		run('kubectl', ['--context', CONTEXT, '-n', NAMESPACE, 'exec', this.pod, '--', 'sh', '-c', `HOME=$(mktemp -d) ${env} runner 2>&1; echo exit=$?`], undefined, 15_000);

	/** Deletes the pod: the controller recreates it on the same volumes. */
	deletePod = () => kube('delete', 'pod', this.pod, '--wait=false');

	/** Holds pushes of the thread's branch at the git server until releasePush (deploy/e2e-pre-receive). */
	async holdPush() {
		await kexec('e2e-git', `mkdir -p git-hold && touch git-hold/${await this.holdName()}`);
	}

	async releasePush() {
		await kexec('e2e-git', `rm -f git-hold/${await this.holdName()}`);
	}

	private async holdName() {
		return (await this.get()).branch.replaceAll('/', '_');
	}

	/** Runs git on origin, the git server's copy of the repo (default plain). */
	origin(args: string, repoName = 'plain') {
		return kexec('e2e-git', `git --git-dir=git/${repoName}.git ${args}`);
	}

	/** Calls a tool of the Banda MCP server from the sandbox, with the thread's runner token, as its agent does. */
	mcp(tool: string, args: object) {
		const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } });
		return this.mcpRaw(body);
	}

	mcpRaw(body: string) {
		return kexec(
			this.pod,
			`curl -sf -X POST "$BANDA_API_URL/mcp" -H "Authorization: Bearer $BANDA_RUNNER_TOKEN" -H "X-Banda-Thread: $BANDA_THREAD_ID" ` +
				`-H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '${body.replaceAll("'", "'\\''")}'`
		);
	}
}

/** A directive for the fake agent that calls a Banda MCP tool (see deploy/fake-claude). */
export const mcpDirective = (tool: string, args: object) => `e2e-mcp:${tool}:${Buffer.from(JSON.stringify(args)).toString('base64')}`;

/** The directive for the command e2e-ask asks to run. */
export const e2eCmd = (command: string) => `e2e-cmd:${Buffer.from(command).toString('base64')}`;

/** Expects the call to fail for this reason: a code (permission_denied) or what the message says. what names the call in a loop. */
export async function refused(call: Promise<unknown>, why: string | RegExp, what = 'the call') {
	const error = await call.then(() => undefined, String);
	if (error === undefined) throw new Error(`${what} succeeded but should have been refused`);
	if (typeof why === 'string') expect(error, what).toContain(why);
	else expect(error, what).toMatch(why);
}

/** A phone: devices['iPhone 13'] without the browser it names, which a context doesn't take. */
export const { defaultBrowserType: _, ...iphone } = devices['iPhone 13'];
/** A thread page's composer; its placeholder (the accessible name) says what a post does, for the owner or a teammate. */
export const composer = (page: Page) => page.getByRole('textbox', { name: /^(Ask the agent…|Message the team|Reply to |Only )/ });
/** Posts text from a thread's page. */
export async function post(page: Page, text: string) {
	await composer(page).fill(text);
	await composer(page).press('Enter');
	await expect(composer(page)).toHaveValue('');
}
/** Waits until a page has loaded what it shows: no skeletons, its text at rest. Its streams never let the network idle. */
export async function settled(page: Page) {
	let last = '';
	await until(
		async () => {
			const now = (await page.locator('body').innerText()).replace(/\d+/g, ''); // ages tick
			const same = now === last && !(await page.locator('[data-testid$=skeleton]').count());
			last = now;
			return same;
		},
		() => `${page.url()} to come to rest, shows:\n${last.slice(0, 500)}`,
		30_000,
		300
	);
}
/** Picks an item of the thread header's menu. */
export async function menu(page: Page, item: string | RegExp) {
	await page.getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: item }).click();
}
/** Picks a repository in the new-thread composer. */
export async function pickRepo(page: Page, url = repo()) {
	await page.getByRole('button', { name: 'Choose repository' }).click();
	await page.getByLabel('Repository URL').fill(url);
	await page.getByRole('button', { name: 'Use' }).click();
}

/** Bytes of a 1x1 PNG. */
export const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);

/**
 * An API process of a test's own (see startApi), on the run's namespace, with extra env, e.g. { IDLE_SUSPEND_AFTER: '5s' }.
 * Stop and start it mid-test; the run's shared API serves the other tests and is never restarted.
 */
export class Api {
	url = '';
	log = '';
	private proc?: ChildProcess;

	constructor(
		private env: Record<string, string>,
		readonly db = DB
	) {}

	async start() {
		const port = Number(new URL(this.url || 'http://x').port) || (await freePort());
		if (env('E2E_WORLD') === 'kind') await run('../deploy/dev.sh', ['host-api', this.namespace, String(port)]); // its sandboxes may reach it (the chart's policies)
		this.url = `http://localhost:${port}`;
		this.log = `${DIR}/api-${port}.log`;
		const out = openSync(this.log, 'a');
		this.proc = spawn(`${DIR}/api`, {
			cwd: '..', // WEB_DIR is relative to the repo
			env: {
				...process.env,
				DEV_AUTH: '1',
				ADDR: `:${port}`,
				PREVIEW_ADDR: `:${await freePort()}`,
				RUNNER_API_URL: `http://${HOST}:${port}`,
				PUBLIC_URL: this.url, // where flows through a forge (the GitHub App's) come back to
				...this.env
			},
			stdio: ['ignore', out, out]
		});
		const exited = new Promise((r) => this.proc!.once('exit', r));
		await until(
			// A path only the API answers OK: not whatever else holds the port on localhost (see ports.ts).
			() => Promise.race([fetch(`${this.url}/.well-known/openid-configuration`).then((r) => r.ok), exited.then(() => Promise.reject(new Error('exited')))]),
			async () => `the API on ${this.url} did not start:\n${(await readFile(this.log, 'utf8')).slice(-2000)}`,
			30_000
		);
	}

	/** Where its sandboxes run. */
	get namespace() {
		return this.env.SANDBOX_NAMESPACE ?? NAMESPACE;
	}

	async stop() {
		const p = this.proc;
		if (!p || p.exitCode !== null) return;
		const exited = new Promise((r) => p.once('exit', r));
		p.kill();
		await exited;
	}

	/** Stops and starts it, with env added to its own. */
	async restart(env: Record<string, string> = {}) {
		await this.stop();
		Object.assign(this.env, env);
		await this.start();
	}
}

type Fixtures = {
	/** as('alice') is alice-<random> in this test only: tests never share users. Pass an Api to call that one. */
	as: (name: string, api?: Api) => User;
	/**
	 * Starts an API of this test's own (see Api) on a fresh database, so neither its schema nor its sweeps touch
	 * other tests' threads; sharedDatabase puts it on the run's. query is added to its DATABASE_URL, e.g. pool_max_conns=1.
	 * namespace gives it a fresh namespace with the sandbox policies, for settings that apply to a whole namespace
	 * (SANDBOX_EGRESS_ALLOW); its threads clone file:///opt/e2e/<repo>.git there, as e2e-git is out of reach.
	 */
	startApi: (env?: Record<string, string>, opts?: { sharedDatabase?: boolean; query?: string; namespace?: boolean }) => Promise<Api>;
};

export const test = base.extend<Fixtures>({
	startApi: async ({}, use) => {
		const apis: Api[] = [];
		const dbs: string[] = [];
		const namespaces: string[] = [];
		await use(async (env = {}, opts = {}) => {
			let db = DB;
			if (!opts.sharedDatabase) {
				db = `${DB}_${randomBytes(3).toString('hex')}`;
				await sql(`CREATE DATABASE ${db} OWNER banda_api`);
				dbs.push(db);
			}
			const url = `${process.env.DATABASE_URL!.replace(/\/[^/?]*(\?.*)?$/, `/${db}`)}${opts.query ? `?${opts.query}` : ''}`;
			env = { DATABASE_URL: url, ...env };
			if (opts.namespace) {
				const ns = `${NAMESPACE}-${randomBytes(3).toString('hex')}`;
				namespaces.push(ns);
				await kubeIn(ns, 'create', 'namespace', ns);
				await kubeIn(ns, 'label', 'namespace', ns, `banda.dev/e2e-run=${RUN}`); // deploy/dev.sh deletes leftovers
				await run('../deploy/dev.sh', ['policies', ns]);
				env = { SANDBOX_NAMESPACE: ns, ...env };
			}
			const api = new Api(env, db);
			apis.push(api);
			await api.start();
			return api;
		});
		await Promise.all(apis.map((a) => a.stop()));
		for (const db of dbs) sql(`DROP DATABASE ${db} WITH (FORCE)`).catch(() => {}); // nothing waits for it, and the run's end drops what is left
		for (const ns of namespaces) await kubeIn(ns, 'delete', 'namespace', ns, '--wait=false');
	},
	// Depends on startApi, so it tears down first, while the test's own APIs still run.
	as: async ({ browser, startApi: _ }, use, testInfo) => {
		const suffix = randomBytes(3).toString('hex');
		const users = new Map<string, { user: User; api?: Api }>();
		await use((name, api) => {
			const key = `${name} ${api?.url ?? API}`;
			if (!users.has(key)) users.set(key, { user: newUser(`${name}-${suffix}`, async () => browser, api?.url, api?.db), api });
			return users.get(key)!.user;
		});
		const ids = [...new Set([...users.values()].map((u) => u.user.id))];
		const owners = ids.map((i) => `'${i}'`).join(',');
		const sandboxes = ids.map((id) => `login-${userHash(id)}`);
		// Per API (a test's own may have its own database): its threads, and their last events on failure.
		for (const { user, api } of new Map([...users.values()].map((u) => [u.api?.url ?? API, u])).values()) {
			const threads = (await sql(`select id from threads where owner_id in (${owners})`, api?.db).catch(() => '')).split('\n').filter(Boolean);
			sandboxes.push(...threads.map((id) => `t-${id}`));
			if (testInfo.status === testInfo.expectedStatus) continue;
			const logFile = api?.log ?? API_LOG;
			const log = await readFile(logFile, 'utf8').catch(() => '');
			for (const id of threads) {
				const t = user.thread(id);
				const info = await t.get().catch(() => undefined);
				const events = await t.events().catch(() => []);
				await testInfo.attach(`thread ${id}`, {
					body: `${Status[info?.status ?? 0]} (owner ${info?.ownerId})\n${describe(events.slice(-40))}\n\nAPI log (${logFile}):\n` +
						log.split('\n').filter((l) => l.includes(id)).slice(-40).join('\n')
				});
			}
		}
		// Bound the pods on the shared kind node: the run's namespace goes at the end anyway.
		if (sandboxes.length && !(await cluster.removeSandboxes(NAMESPACE, sandboxes))) await kube('delete', 'sandbox', ...sandboxes, '--ignore-not-found', '--wait=false');
		// The users' tabs: Playwright closes only the contexts of its own page fixture, and the worker's browser
		// outlives the test. Left open they took 12 GB by the end of a run and stalled CI's runner in swap.
		await Promise.all(browser.contexts().map((c) => c.close()));
	}
});
