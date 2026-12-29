// Run: node src/lib/inbox.check.ts
import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import { alerts, asking, asks, families, raceTitle, merge, sectionOf, size } from './inbox.ts';
import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import { WatchThreadsResponseSchema, Status, type Thread } from './gen/banda/v1/banda_pb.js';
import { waitingFor } from './projects.ts';
import cases from './alerts.cases.json' with { type: 'json' };

const now = Date.now();
const t = (id: string, status: Status, more = {}) =>
	({ id, status, ownerId: 'bob', title: id, permissionTools: [], turnRequests: 0, updatedAt: timestampFromMs(now), ...more }) as unknown as Thread;
const eq = (got: unknown, want: unknown, msg: string) => {
	if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${msg}: got ${JSON.stringify(got)}`);
};

// The cases internal/api/alerts.go runs too.
for (const c of cases) {
	const read = (j: object) => fromJson(WatchThreadsResponseSchema, j as JsonValue);
	const prev = read(c.prev);
	eq(alerts(prev.threads, !!prev.loginNeeded, read(c.next)), c.want, c.name);
}

const at = (id: string, ms: number) => t(id, Status.WORKING, { updatedAt: timestampFromMs(ms) });
const list = [at('b', 2), at('a', 1)];
const merged = (res: object) => merge(list, { all: false, threads: [], gone: [], ...res }).map((t) => t.id);
eq(merged({ threads: [at('a', 3), at('c', 1)] }), ['a', 'b', 'c'], 'what changed replaces what was, latest first');
eq(merged({ gone: ['b'] }), ['a'], 'what left the list goes');
eq(merged({ all: true, threads: [at('c', 1)] }), ['c'], 'the whole list replaces it');
eq(merge(list, { all: false, threads: [], gone: [] }) === list, true, 'a keepalive changes nothing');

const old = timestampFromMs(now - 4 * 24 * 3600_000);
eq(sectionOf(t('r', Status.AWAITING_INPUT)), 'ready', 'a finished thread is ready');
eq(sectionOf(t('r', Status.SUSPENDED)), 'ready', 'a paused thread with nothing pending is ready');
eq(sectionOf(t('r', Status.SUSPENDED, { updatedAt: old })), 'earlier', 'an old, read one sinks');
eq(sectionOf(t('r', Status.AWAITING_INPUT, { updatedAt: old, unread: true })), 'ready', 'unless unread');
eq(sectionOf(t('r', Status.AWAITING_INPUT, { turnRequests: 1 })), 'needs', 'a turn request needs me');
eq(sectionOf(t('r', Status.WORKING, { permissionPending: true, permissionTools: ['Bash'] })), 'needs', 'a permission request needs me');
eq(sectionOf(t('r', Status.ERRORED)), 'needs', 'an error needs me');

const waits = (more: object) => waitingFor(t('r', Status.AWAITING_INPUT, more), 'alice', (id) => id);
eq(waits({}), '', 'nothing asked, nobody waited on');
eq(waits({ permissionTools: ['Bash'] }), 'Waiting for bob · Bash', 'a permission request waits on the owner');
eq(waits({ permissionTools: ['Bash'], trusted: true }), 'Waiting for you · Bash', 'or on me, if I am trusted');
eq(waits({ handoffTo: 'alice' }), 'Waiting for you · handoff', 'a thread handed to me waits on me');
eq(waits({ handoffTo: 'carol' }), 'Waiting for carol · handoff', 'handed to someone else, on them');
eq(waits({ handoffTo: 'carol', permissionTools: ['Bash'] }), 'Waiting for bob · Bash', 'a request comes first');

const fam = families([
	t('p', Status.WORKING),
	t('c1', Status.WORKING, { parentId: 'p' }),
	t('c2', Status.ERRORED, { parentId: 'p' }),
	t('g', Status.WORKING, { parentId: 'c1' }),
	t('orphan', Status.WORKING, { parentId: 'gone' }),
	t('s', Status.AWAITING_INPUT, { settled: true })
]);
eq(fam.needs.map((f) => f.thread.id), ['p'], 'a sub-thread needing me pulls its family into Needs input');
eq(fam.needs[0].children.map((f) => f.thread.id), ['c1', 'c2'], 'sub-threads nest under their parent');
eq(fam.needs[0].children[0].children.map((f) => f.thread.id), ['g'], 'sub-sub-threads nest too');
eq(fam.working.map((f) => f.thread.id), ['orphan'], "a thread whose parent isn't listed is a root");
eq(fam.settled.map((f) => f.thread.id), ['s'], 'others keep their own section');
const fam2 = families([t('q', Status.WORKING), t('q1', Status.WORKING, { parentId: 'q', permissionPending: true }), t('q2', Status.WORKING, { parentId: 'q', turnRequests: 1 })]);
eq(fam2.needs.map((f) => f.thread.id), ['q'], "a sub-thread's permission request or turn request pulls its family into Needs input");
eq(families([t('d', Status.WORKING), t('d1', Status.AWAITING_INPUT, { parentId: 'd' })]).ready.map((f) => f.thread.id), ['d'], 'a finished sub-thread makes its family ready');

const race = families([
	t('x', Status.WORKING),
	t('r1', Status.WORKING, { raceId: 'R', title: 'Fix it (1/3)' }),
	t('r2', Status.AWAITING_INPUT, { raceId: 'R', title: 'Fix it (2/3)' }),
	t('r3', Status.WORKING, { raceId: 'R', title: 'Fix it (3/3)' }),
	t('f', Status.WORKING, { raceId: 'F' })
]);
eq(race.ready.map((f) => [f.race, f.thread.id, f.children.map((c) => c.thread.id)]), [['R', 'r2', ['r1', 'r2', 'r3']]], 'a race is one family led by its most urgent try');
eq(race.working.map((f) => f.thread.id), ['x', 'f'], 'a lone fork is a thread of its own');
eq([size(race.ready[0]), raceTitle(race.ready[0].thread)], [3, 'Fix it'], 'a race counts its tries');

eq(asking(asks(t('w', Status.WORKING, { permissionTools: ['Bash'] }))), 'Bash', 'waits on a tool');
eq(asking(asks(t('w', Status.WORKING, { permissionTools: ['ExitPlanMode'] }))), 'plan', 'waits on a plan');
eq(asking(asks(t('w', Status.WORKING, { permissionTools: ['Bash'], turnRequests: 1 }))), '2 requests', 'waits on several');
console.log('inbox ok');
