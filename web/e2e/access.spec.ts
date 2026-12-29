// Who may call what. The tables list every RPC of the generated services: one that is added without a row fails here.
import { ThreadService, SettingsService, UserService, RunnerService, UpdateThreadRequestSchema } from '../src/lib/gen/banda/v1/banda_pb.js';
import { createClient } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { API, contractHeader, expect, kexec, LoginAction, Mode, OIDC_API, PermissionDecision, PermissionMode, refused, runnerToken, sql, test, userHash, type Thread, type User } from './fixtures.ts';

type Service = typeof ThreadService | typeof UserService | typeof SettingsService;

/** Calls an RPC by its name; a stream counts once it sent something. */
async function call(service: Service, client: object, method: string, req: object) {
	const answer = (client as Record<string, (req: object, options: object) => unknown>)[method](req, { signal: AbortSignal.timeout(20_000) });
	if ((service.method as Record<string, { methodKind: string }>)[method].methodKind === 'unary') return answer;
	for await (const m of answer as AsyncIterable<unknown>) return m;
	throw new Error(`${method} ended without a message`);
}

const OWNER = 'only the thread owner can do this';
const DOWN = 'the environment is not running'; // past the question who may: these need a pod

/** What a teammate who isn't trusted gets for each RPC on someone's thread: a refusal, or undefined for an answer. */
const teammate = (t: Thread, bob: User): Record<keyof typeof ThreadService.method, [request: object, refusal?: string]> => {
	const threadId = t.id;
	const target = { kind: { case: 'threadId', value: threadId } };
	return {
		// Everyone reads every thread, and posts into it.
		getThread: [{ threadId }],
		getDiff: [{ threadId }],
		listThreads: [{ ownerId: t.user.id }],
		history: [{ threadId }],
		watchThread: [{ threadId }],
		sendMessage: [{ threadId, message: { text: 'hello' } }],
		sendTyping: [{ threadId }],
		search: [{ query: 'hello' }],
		raceCompare: [{ threadIds: [threadId] }],
		listFiles: [{ threadId }, DOWN],
		readFile: [{ threadId, path: 'README' }, DOWN],
		previewOpen: [{ threadId, port: 5173, path: '/' }],
		permissionVote: [{ threadId, requestId: 'question', answers: { a: 'b' } }],
		pullRequestGet: [{ threadId }],
		// They start threads of their own from it.
		createThreads: [{ parentId: threadId, prompt: ' ' }, 'prompt is required'],
		fork: [{ threadId, tries: Array(9).fill({}) }, 'at most'],
		// Their own view of it, and their own lists and devices.
		setView: [{ threadId, settled: true, read: true }],
		watchThreads: [{}],
		brief: [{}],
		briefSeen: [{ until: { seconds: 0n } }],
		reportActive: [{ tab: 'x', path: '/' }],
		pushSubscribe: [{ endpoint: 'https://push.evil.example' }, 'push service'],
		pushUnsubscribe: [{ endpoint: 'https://push.evil.example' }],
		pushTest: [{ endpoint: 'https://push.evil.example' }, 'no subscription'],
		listForgeRepos: [{}],
		// On the forge they act as themselves, with a token of their own.
		pullRequestComment: [{ threadId, body: 'hello' }, 'no pull request'],
		pullRequestResolve: [{ threadId, reviewThread: 'x' }, 'no pull request'],
		// The owner's alone: how it runs, its environment, whose it is.
		interrupt: [{ threadId }, OWNER],
		retry: [{ threadId }, OWNER],
		updateThread: [{ threadId, title: 'mine' }, OWNER], // every field: below
		permissionRevoke: [{ threadId, rule: 'Bash' }, OWNER],
		permissionAnswer: [{ threadId, requestId: 'question', decision: PermissionDecision.ALLOW }, DOWN], // permissions.spec.ts, with a pod
		resolveTurn: [{ threadId, requestSeq: 1n, approve: true }, OWNER],
		addRepository: [{ threadId, repoUrl: '' }, OWNER],
		push: [{ threadId }, OWNER],
		wake: [{ threadId }, OWNER],
		openTerminal: [{ target, cols: 80, rows: 24, command: 'id' }, OWNER],
		writeTerminal: [{ target, input: { data: new TextEncoder().encode('id\n') } }, OWNER],
		racePick: [{ threadId }, OWNER],
		handoffOffer: [{ threadId, toUserId: bob.id }, OWNER],
		handoffAnswer: [{ threadId, accept: true }, OWNER],
		pullRequestCreate: [{ threadId, title: 'x' }, OWNER],
		pullRequestLink: [{ threadId }, OWNER],
		pullRequestUpdate: [{ threadId, title: 'x' }, OWNER],
		pullRequestMerge: [{ threadId, method: 'merge' }, OWNER],
		pullRequestChoices: [{ threadId }, OWNER]
	};
};

test('a teammate reads a thread and posts into it; what runs it, its environment and whose it is stay its owner’s, RPC by RPC', { tag: '@key' }, async ({ as }) => {
	const [alice, bob, carol] = [as('alice'), as('bob'), as('carol')];
	await bob.users.me({}); // known, so that he can be handed a thread
	const seed = () =>
		alice.seed({ permissions: '{"question": "AskUserQuestion"}', allowed_tools: '{Bash}', handoff_to: carol.id, env_delete_at: '2020-01-01' }); // each RPC gets as far as who asks
	const t = await seed();
	const before = await t.get();
	const rows = teammate(t, bob);
	expect(Object.keys(rows).sort(), 'an RPC without a row').toEqual(Object.keys(ThreadService.method).sort());
	const wrong: string[] = [];
	for (const [method, [req, refusal]] of Object.entries(rows)) {
		const error = await call(ThreadService, bob.threads, method, req).then(() => '', String);
		if (refusal ? !error.includes(refusal) : error) wrong.push(`${method}: ${error || 'answered'}`);
	}
	expect(wrong).toEqual([]);
	const changes = { title: 'mine', mode: Mode.CHAT, model: 'claude-haiku-5-5', effort: 'low', profile: 'business', permissionMode: PermissionMode.BYPASS, trusted: true, teamIdentity: true };
	expect(['threadId', ...Object.keys(changes)].sort(), 'a field nobody tries').toEqual(UpdateThreadRequestSchema.fields.map((f) => f.localName).sort());
	// Without a team identity that is what everyone hears; whose it is to turn on, where there is one: claude-auth.spec.ts.
	for (const [field, value] of Object.entries(changes)) await refused(t.as(bob).update({ [field]: value }), field === 'teamIdentity' ? 'no team identity' : OWNER, field);
	const after = await t.get();
	for (const k of ['ownerId', 'status', 'title', 'model', 'permissionMode', 'trusted', 'allowedTools', 'handoffTo', 'settled', 'environmentDeleted'] as const)
		expect(after[k], k).toEqual(before[k]);

	await test.step('the owner gets past that question, so the refusals are about who asks', async () => {
		const mine = await seed();
		const [asOwner, starts] = [teammate(mine, bob), ['wake', 'handoffAnswer']]; // that would start a pod; that is Carol's
		for (const [method, [req, refusal]] of Object.entries(asOwner)) {
			if (refusal !== OWNER || starts.includes(method)) continue;
			const error = await call(ThreadService, alice.threads, method, req).then(() => '', String);
			expect(error, method).not.toContain(OWNER);
		}
	});
});

test('without a session no RPC answers, whatever headers the request carries', { tag: '@key' }, async () => {
	const transport = createConnectTransport({
		baseUrl: OIDC_API,
		interceptors: [(next) => (req) => {
			for (const [k, v] of Object.entries({ 'X-Banda-User': 'alice', ...contractHeader })) req.header.set(k, v);
			return next(req);
		}]
	});
	for (const service of [ThreadService, UserService, SettingsService])
		for (const method of Object.keys(service.method)) await refused(call(service, createClient(service, transport), method, {}), 'sign in required', `${service.name}.${method}`);
	expect((await fetch(`${OIDC_API}/files`, { method: 'POST', headers: { 'X-Banda-User': 'alice' }, body: 'x' })).status).toBe(401);
});

test('a runner token opens its own thread only: not another of the same owner’s, not their login environment', { tag: '@key' }, async ({ as }) => {
	const alice = as('alice');
	const [t, other] = [await alice.ready(), await alice.seed()];
	await sql(`UPDATE threads SET runner_hash = 'x' WHERE id = '${other.id}'`); // as if it ran, too
	expect(await alice.login(LoginAction.LOGIN)).toContain('Login successful');
	const [token, loginToken] = [await runnerToken(t.pod), await runnerToken(`login-${userHash(alice.id)}`)];
	const runner = createClient(RunnerService, createConnectTransport({ baseUrl: API }));
	const mcp = (threadId: string, bearer: string) =>
		fetch(`${API}/mcp`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${bearer}`, 'X-Banda-Thread': threadId, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
		}).then((r) => r.status);

	expect(await mcp(t.id, token)).toBe(200);
	for (const [threadId, bearer] of [[other.id, token], [t.id, loginToken]] as const) {
		expect(await mcp(threadId, bearer)).toBe(401);
		for (const method of ['forkPatch', 'gitCredential'] as const) await refused(runner[method]({ threadId, token: bearer }), 'unknown thread or bad token', method);
	}
	// The stream a runner serves its thread over, dialed by the real runner: only it speaks it.
	const dial = (env: string) => kexec(t.pod, `mkdir -p /tmp/second; HOME=/tmp/second ${env} timeout 15 runner 2>&1; echo exit=$?`);
	expect(await dial(`BANDA_THREAD_ID=${other.id}`)).toContain('unknown thread or bad token');
	expect(await dial(`BANDA_THREAD_ID= BANDA_LOGIN_USER_ID=${alice.id}`)).toContain('unknown user or bad token');
});
