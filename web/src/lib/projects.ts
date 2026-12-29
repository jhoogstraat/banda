// Threads by project, by what they wait on and by how the team board groups them. Shared with the mobile app.
import { timestampMs } from '@bufbuild/protobuf/wkt';
import { SearchKind, Status, type BriefItem, type BriefResponse, type Thread } from './gen/banda/v1/banda_pb.js';
import { asking, asks } from './inbox.ts';
import { isSnoozed } from './snooze.ts';

// The project of threads without a repository, where a project is a repo URL and '' means all of them.
export const noRepo = 'none';
export const projectOf = (t: { repoUrl: string }) => t.repoUrl || noRepo;

/** The projects of `threads`, in their order. */
export const projectsOf = (threads: { repoUrl: string }[]) => [...new Set(threads.map(projectOf))];

// "github.com/org/repo.git" -> "org/repo".
export const projectName = (url: string) =>
	!url || url === noRepo
		? 'No repository'
		: url
				.replace(/\.git$/, '')
				.split('/')
				.slice(-2)
				.join('/');

// Which threads a list shows: one project's ('' for all), and those whose title or project says `text`.
export type Filter = { project: string; text: string };
export const matches = (t: { title: string; repoUrl: string }, { project, text }: Filter) =>
	(!project || projectOf(t) === project) && `${t.title} ${projectName(t.repoUrl)}`.toLowerCase().includes(text.trim().toLowerCase());

export const titleOf = (t: { title: string }) => t.title || 'Untitled thread';

/** What a thread on the board overlaps with, which names only the newest: "Overlaps with a, b, c and 4 more". */
export const overlapsWith = ({ overlaps, overlapCount: n }: { overlaps: { title: string }[]; overlapCount: number }) =>
	n ? `Overlaps with ${overlaps.map(titleOf).join(', ')}${n > overlaps.length ? ` and ${n - overlaps.length} more` : ''}` : '';

/** Who an actor is: a user's id, or "agent:<threadId>" for another agent posting through MCP. */
export const nameOf = (users: { id: string; name: string }[], id: string) =>
	id.startsWith('agent:') ? `Agent · ${id.slice(6, 12)}` : (users.find((u) => u.id === id)?.name ?? id);

/**
 * The branch the latest of `threads` on a repository started from. Not a sub-thread, which starts from its parent's, nor
 * one that failed: its branch may be the reason.
 */
export function branchOf(threads: Thread[], repoUrl: string) {
	const there = threads.filter((t) => t.repoUrl === repoUrl && t.baseBranch && !t.parentId && t.status !== Status.ERRORED);
	const age = (t: Thread) => (t.createdAt ? timestampMs(t.createdAt) : 0);
	return there.sort((a, b) => age(b) - age(a))[0]?.baseBranch ?? 'main';
}

export const lastActive = (t: Thread) => {
	const ts = t.activity?.time ?? t.updatedAt;
	return ts ? timestampMs(ts) : 0;
};

// "Waiting for you · Bash" while the thread waits on a person's answer: me if I can give it (my thread, or a
// trusted one with a request other than a plan), else its owner; or whom it is handed to. '' when it waits on nobody.
export function waitingFor(t: Thread, me: string | undefined, name: (id: string) => string) {
	const list = asks(t);
	if (t.handoffTo && (t.handoffTo === me || !list.length)) return `Waiting for ${t.handoffTo === me ? 'you' : name(t.handoffTo)} · handoff`;
	if (!list.length) return '';
	const mine = t.ownerId === me || (t.trusted && t.permissionTools.some((n) => n !== 'ExitPlanMode'));
	return `Waiting for ${mine ? 'you' : name(t.ownerId)} · ${asking(list)}`;
}

/** A thread's state in a word, beside its dot. */
export const statusWords: Partial<Record<Status, string>> = {
	[Status.STARTING]: 'Starting',
	[Status.WORKING]: 'Working',
	[Status.AWAITING_INPUT]: 'Ready',
	[Status.ERRORED]: 'Failed',
	[Status.SUSPENDED]: 'Paused'
};

/** What the thread's header says under its title: what it waits for, else whose it is (a teammate's) and its state. */
export const standing = (t: Thread, me: string | undefined, name: (id: string) => string) =>
	waitingFor(t, me, name) || [t.ownerId !== me && name(t.ownerId), t.settled ? 'Settled' : isSnoozed(t) ? 'Snoozed' : statusWords[t.status]].filter(Boolean).join(' · ');

// A person's board threads by what matters, as the sidebar sorts them: blocked on them (a request or a failure), the
// agent working, finished (Ready, or paused in the last day), and paused before (only counted).
export type BoardGroups = { needs: Thread[]; working: Thread[]; done: Thread[]; older: Thread[] };
export function boardGroup(t: Thread, now = Date.now()): keyof BoardGroups {
	if (t.turnRequests || t.permissionPending || t.status === Status.ERRORED) return 'needs';
	if (t.status === Status.STARTING || t.status === Status.WORKING) return 'working';
	if (t.status !== Status.SUSPENDED) return 'done';
	return now - lastActive(t) < 86_400_000 ? 'done' : 'older';
}

export type BoardPerson = BoardGroups & { id: string; quiet: boolean };
// Each person's board threads by what matters, in the server's order: latest first. Me first, then whoever was active
// most recently; people with nothing but older threads are quiet.
export function boardPeople(board: Thread[], users: { id: string }[], me: string, now = Date.now()): BoardPerson[] {
	const by = new Map<string, BoardGroups>();
	const add = (id: string) => by.get(id) ?? by.set(id, { needs: [], working: [], done: [], older: [] }).get(id)!;
	if (me) add(me);
	for (const t of board) add(t.ownerId)[boardGroup(t, now)].push(t);
	for (const u of users) add(u.id);
	const recent = (g: BoardGroups) => Math.max(0, ...[...g.needs, ...g.working, ...g.done, ...g.older].map(lastActive));
	return [...by]
		.map(([id, g]) => ({ id, ...g, quiet: id !== me && !g.needs.length && !g.working.length && !g.done.length }))
		.sort((a, b) => Number(b.id === me) - Number(a.id === me) || recent(b) - recent(a));
}

// "2 waiting · 1 working · 3 done".
export const boardCounts = (g: BoardGroups) =>
	[g.needs.length && `${g.needs.length} waiting`, g.working.length && `${g.working.length} working`, g.done.length && `${g.done.length} done`].filter(Boolean).join(' · ');

// What a thread is up to, in one line, for the board.
export function doing(t: Thread, me: string | undefined, name: (id: string) => string) {
	const wait = waitingFor(t, me, name);
	if (wait) return wait;
	if (t.envWaiting) return t.envWaiting;
	if (t.status === Status.AWAITING_INPUT) return `Ready for ${t.ownerId === me ? 'you' : name(t.ownerId)}`;
	if (t.status === Status.SUSPENDED) return statusWords[t.status]!;
	const a = t.activity;
	if (!a?.text) return t.status === Status.ERRORED ? statusWords[t.status]! : '';
	return a.actor === 'agent' ? `Agent: ${a.text}` : a.actor === 'system' ? a.text : `${name(a.actor)}: ${a.text}`;
}

/** What happened since my last visit, by what it asks of me; only what there is. */
export const briefSections = (b: BriefResponse) =>
	(
		[
			['Waiting on you', b.waiting],
			['Finished', b.finished],
			['Sub-threads started', b.spawned],
			['Settled', b.settled]
		] as [string, BriefItem[]][]
	).filter(([, list]) => list.length);

/** What a search can be limited to: as the address says it (?kind=), as people read it, and as the API takes it. */
export const searchKinds: [string, string, SearchKind][] = [
	['', 'Everything', SearchKind.UNSPECIFIED],
	['people', 'Messages', SearchKind.PEOPLE],
	['agent', 'Agent replies', SearchKind.AGENT],
	['code', 'Tool calls and reviews', SearchKind.CODE]
];

/** What takes back a refused change: its keys as they were (`was`), but not one that is something else by now. */
export const undo = <T extends object>(now: T, change: Partial<T>, was: T) =>
	Object.fromEntries((Object.keys(change) as (keyof T)[]).filter((k) => now[k] === change[k]).map((k) => [k, was[k]])) as Partial<T>;
