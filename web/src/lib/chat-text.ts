// What the chat says about its events, and what a question's answers are. Shared with the mobile app.
import { timestampDate, type Timestamp } from '@bufbuild/protobuf/wkt';
import type { Item } from './events.ts';
import { forgeAction } from './forge.ts';
import { Mode, PermissionDecision, SetupState, Status, type HandoffOffered, type HandoffResolved, type ModelSwitch, type PermissionResolved, type Thread, type TurnRequestResolved } from './gen/banda/v1/banda_pb.js';
import { shortModel } from './options.ts';
import { permissionLabel, ruleLabel } from './permissions.ts';
import { profileLabel } from './profiles.ts';
import { projectName, titleOf } from './projects.ts';
import { changeText, duration } from './pullrequests.ts';
import { usd } from './format.ts';
import { text } from './tools.ts';

type Name = (id: string) => string;

export const took = (ms: number) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : duration(new Date(0), new Date(ms)));

/** The time, with the day once it isn't today. */
export function clock(t?: Timestamp) {
	if (!t) return '';
	const d = timestampDate(t);
	const today = d.toDateString() === new Date().toDateString();
	return d.toLocaleString([], { ...(today ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' });
}

/** Under the message that first runs on another model or thinking level: only what changed, as `medium → xhigh`. */
export function switchText(s?: Pick<ModelSwitch, 'fromModel' | 'fromEffort' | 'toModel' | 'toEffort'>) {
	if (!s) return '';
	const model = s.fromModel !== s.toModel;
	const effort = s.fromEffort !== s.toEffort;
	const side = (m: string, e: string) => [model && shortModel(m), effort && e].filter(Boolean).join(' ');
	return model || effort ? `${side(s.fromModel, s.fromEffort)} → ${side(s.toModel, s.toEffort)}` : '';
}

/** A notice that Claude Code has no login that works. */
export const loginNeeded = (text: string) => /not logged in|rejected the login/.test(text);

export const lineageVerb = { [Status.STARTING]: 'was spawned', [Status.AWAITING_INPUT]: 'finished', [Status.ERRORED]: 'failed' } as Partial<Record<Status, string>>;

/** An event that is one line across the chat, as a sentence; '' for the kinds that show more than a line. */
export function lineText(item: Item, name: Name): string {
	const who = name(item.actor);
	switch (item.kind) {
		case 'turn':
			return item.turn.isError ? `Turn failed: ${item.turn.error}` : `Turn finished in ${took(Number(item.turn.durationMs))} · ${usd(item.turn.costUsd)}`;
		case 'autoPush':
			return item.value.detail.replaceAll('`', '');
		case 'modeChanged': {
			const { mode, reason } = item.value;
			if (reason) return `Chat mode: ${who} ${reason}, so the agent only sees @agent messages`;
			if (item.actor !== 'system') return mode === Mode.CHAT ? `${who} switched to chat mode` : `${who} switched back to agent mode`;
			return mode === Mode.CHAT ? 'Chat mode on' : 'Agent mode';
		}
		case 'agentSettings':
			return item.value.profile ? `${who} switched to ${profileLabel(item.value.profile)}` : '';
		case 'repoAdded':
			return item.value.repoUrl ? `${who} added ${projectName(item.value.repoUrl)} · ${item.value.baseBranch}` : `${who} removed the repository`;
		case 'threadRenamed':
			return `${who} renamed this thread to ${item.value.title}`;
		case 'permissionModeChanged':
			return `${item.actor === 'agent' ? 'The agent' : who} switched to ${permissionLabel(item.value.mode)}`;
		case 'permissionRevoked':
			return `${who} no longer always allows ${ruleLabel(item.value.rule)}`;
	}
	return '';
}

/** An event that is a quiet line about something else: `subject` stands out in it, `href` opens it. */
export type Mention = { before?: string; subject?: string; after?: string; href?: string };
export function mentionLine(item: Item, name: Name, threadId: string): Mention | undefined {
	switch (item.kind) {
		case 'lineageUpdate': {
			const { title, status, text, threadId: child } = item.value;
			const by = status === Status.STARTING && item.actor !== 'agent' ? ` by ${name(item.actor)}` : '';
			return { subject: title, after: ` ${lineageVerb[status] ?? ''}${by}${text ? `: ${text}` : ''}`, href: `/t/${child}` };
		}
		case 'overlap': {
			const o = item.value;
			return { before: 'Now overlaps with ', subject: titleOf(o), after: ` by ${name(o.ownerId)}: ${o.paths.join(', ')}`, href: `/t/${o.threadId}` };
		}
		case 'pullRequestChanged':
			return { before: `${changeText(item.value, item.actor === 'system' ? '' : name(item.actor))}: `, subject: item.value.pullRequest!.title, href: `/t/${threadId}/pull` };
		case 'portOpened':
			return { before: `${item.value.process || 'Something'} is listening on :${item.value.port}`, href: `/t/${threadId}/browser?port=${item.value.port}` };
		case 'forkNote': {
			const n = item.value;
			const who = name(item.actor);
			if (n.threadId === threadId) return { before: `${who} picked this try.` };
			return { before: `${who} ${n.picked ? 'picked another try' : `forked this after turn ${n.turn}`}: `, subject: n.title, href: `/t/${n.threadId}` };
		}
	}
}

/** Why the thread's work can't be pushed to origin, and where its owner changes that. */
export function noPush(why: string): { says: string; action?: { label: string; href: string } } {
	const says = why.replaceAll('`', '');
	const action = forgeAction(why);
	// The button names the action, so the line needn't say where.
	if (action) return { says: says.replace(/https?:\/\/\S+\/installations\/new/, 'GitHub').replace(/ in Settings\b/i, ''), action };
	if (!why.includes('GIT_TOKEN')) return { says };
	return {
		says: "This thread's work only lives in its environment: pushing to origin needs a GIT_TOKEN.",
		action: { label: 'Add GIT_TOKEN in Settings', href: '/settings?secret=GIT_TOKEN#secrets' }
	};
}

/** The setup step that failed, if that is why the thread stopped (`reason`, from the API). */
export function failedStep(items: Item[], reason: string) {
	const setup = reason.startsWith('Setup failed') ? items.findLast((i) => i.kind === 'setup') : undefined;
	return setup?.steps.find((s) => s.state === SetupState.FAILED);
}

/** The repository was never checked out (a wrong URL or base branch): the owner may still change or remove it. */
export const repoFixable = (t: Thread | undefined, me: string | undefined, items: Item[], reason: string) =>
	!!t?.repoUrl && t.ownerId === me && t.status === Status.ERRORED && failedStep(items, reason)?.id === 'checkout';

/** How a handoff ended. */
export const handoffOutcome = (offer: HandoffOffered, r: HandoffResolved & { by: string }, name: Name) => `${name(r.by)} ${r.accepted ? 'accepted' : r.by === offer.toUserId ? 'declined' : 'cancelled the handoff'}`;

/** How a teammate's turn request ended. */
export const requestOutcome = (r: TurnRequestResolved & { by: string }, name: Name) =>
	`${r.by === 'system' ? 'Withdrawn' : `${r.approved ? 'Approved' : 'Declined'} by ${name(r.by)}`}${r.note ? `: ${r.note}` : ''}`;

/** How a permission request, a plan or a question (`tool` says which) ended. */
export function permissionOutcome(tool: string, r: PermissionResolved & { by: string }, name: Name) {
	const by = name(r.by);
	const plan = tool === 'ExitPlanMode';
	const question = tool === 'AskUserQuestion';
	const changed = r.updatedInputJson ? ', with changes' : '';
	const why = r.message ? `: ${r.message}` : '';
	switch (r.decision) {
		case PermissionDecision.ALLOW:
			return question ? `Answered by ${by}` : plan ? `Plan approved by ${by}, now: ${permissionLabel(r.mode).toLowerCase()}` : `Allowed once by ${by}${changed}`;
		case PermissionDecision.ALLOW_ALWAYS:
			return `${ruleLabel(r.rule || tool)} allowed in this thread by ${by}${changed}`;
		case PermissionDecision.DENY:
			return `${question ? 'Declined' : plan ? 'Sent back for more planning' : 'Denied'} by ${by}${why}`;
		case PermissionDecision.CANCELED:
			return 'Withdrawn by the agent';
	}
	return 'Lost: the environment restarted before an answer. Ask the agent again if it still needs this.';
}

// The agent's clarifying questions (AskUserQuestion). Answers are the chosen labels, several joined by ", ", or the
// "Other" text (see docs/research/claude-headless.md, Permissions).
export type Question = { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] };
type Votes = Record<string, Record<string, string>>;

export function questionsOf(inputJson: string): Question[] {
	try {
		const { questions } = JSON.parse(inputJson) as { questions?: unknown };
		if (!Array.isArray(questions)) return [];
		return questions
			.filter((q) => q && typeof q === 'object')
			.map((q) => ({
				question: text(q.question),
				header: text(q.header) || undefined,
				multiSelect: !!q.multiSelect,
				options: (Array.isArray(q.options) ? q.options : []).map((o: unknown) => {
					const { label, description } = Object(o);
					return typeof o === 'string' ? { label: o } : { label: text(label), description: text(description) || undefined };
				})
			}));
	} catch {
		return [];
	}
}

/** The answer to a question from the options picked and the text typed under "Other". */
export const answerOf = (q: Question, picks: string[] = [], other = '') =>
	q.multiSelect ? [...picks, other.trim()].filter(Boolean).join(', ') : other.trim() || picks[0] || '';

/** Who voted for an option; votes that match no option are free text. */
export const voters = (votes: Votes, q: Question, label: string) =>
	Object.entries(votes)
		.filter(([, a]) => a[q.question]?.split(', ').includes(label))
		.map(([user]) => user);
export const freeVotes = (votes: Votes, q: Question) =>
	Object.entries(votes)
		.filter(([, a]) => a[q.question] && !q.options.some((o) => a[q.question].split(', ').includes(o.label)))
		.map(([user, a]) => ({ user, answer: a[q.question] }));

/** What is picked and typed for a question before it is sent. */
export type Draft = { picks: string[]; other: string };
/** The draft an earlier vote of mine starts it from. */
export const draftOf = (q: Question, vote: Record<string, string> = {}): Draft => ({
	picks: q.options.map((o) => o.label).filter((label) => voters({ vote }, q, label).length),
	other: freeVotes({ vote }, q)[0]?.answer ?? ''
});
/** The draft after a tap on an option, or something typed under "Other": only a question that takes several keeps both. */
export const pick = (q: Question, { picks, other }: Draft, label: string): Draft =>
	q.multiSelect ? { picks: picks.includes(label) ? picks.filter((l) => l !== label) : [...picks, label], other } : { picks: [label], other: '' };
export const typeOther = (q: Question, { picks }: Draft, other: string): Draft => ({ picks: q.multiSelect || !other ? picks : [], other });

/** An attachment's size. */
export const fileSize = (n: bigint) => (n < 1024n ? `${n} B` : n < 1048576n ? `${(Number(n) / 1024).toFixed(0)} KB` : `${(Number(n) / 1048576).toFixed(1)} MB`);
