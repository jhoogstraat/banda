// What the chat says about its events, and what a question's answers are. Shared with the mobile app.
import { timestampDate, type Timestamp } from '@bufbuild/protobuf/wkt';
import type { Item } from './events.ts';
import { Mode, PermissionDecision, Status, type PermissionResolved, type TurnRequestResolved } from './gen/banda/v1/banda_pb.js';
import { permissionLabel, ruleLabel } from './permissions.ts';
import { profileLabel } from './profiles.ts';
import { projectName } from './projects.ts';
import { duration } from './pullrequests.ts';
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

/** A notice that Claude Code has no login that works. */
export const loginNeeded = (text: string) => /not logged in|rejected the login/.test(text);

export const lineageVerb = { [Status.STARTING]: 'was spawned', [Status.AWAITING_INPUT]: 'finished', [Status.ERRORED]: 'failed' } as Partial<Record<Status, string>>;

/** An event that is one line across the chat, as a sentence; '' for the kinds that show more than a line. */
export function lineText(item: Item, name: Name): string {
	switch (item.kind) {
		case 'turn':
			return item.turn.isError ? `Turn failed: ${item.turn.error}` : `Turn finished in ${took(Number(item.turn.durationMs))} · ${usd(item.turn.costUsd)}`;
		case 'push':
			return item.text.replaceAll('`', '');
		case 'mode': {
			const who = name(item.actor);
			if (item.reason) return `Chat mode: ${who} ${item.reason}, so the agent answers only @agent`;
			if (item.actor !== 'system') return item.mode === Mode.CHAT ? `${who} switched to chat mode` : `${who} switched back to agent mode`;
			return item.mode === Mode.CHAT ? 'Chat mode on' : 'Agent mode';
		}
		case 'settings': {
			// The event has the model and effort if they changed, the profile if it did.
			const s = item.settings;
			return `${name(item.actor)} switched to ${[s.model && `${s.model} · ${s.effort}`, s.profile && profileLabel(s.profile)].filter(Boolean).join(' · ')}`;
		}
		case 'repo':
			return item.repo.repoUrl ? `${name(item.actor)} added ${projectName(item.repo.repoUrl)} · ${item.repo.baseBranch}` : `${name(item.actor)} removed the repository`;
		case 'renamed':
			return `${name(item.actor)} renamed this thread to ${item.title}`;
		case 'permissionMode':
			return `${item.actor === 'agent' ? 'The agent' : name(item.actor)} switched to ${permissionLabel(item.mode)}`;
		case 'revoked':
			return `${name(item.actor)} no longer always allows ${ruleLabel(item.rule)}`;
	}
	return '';
}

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
// "Other" text (see docs/research/claude-headless.md §4).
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

/** An attachment's size. */
export const fileSize = (n: bigint) => (n < 1024n ? `${n} B` : n < 1048576n ? `${(Number(n) / 1024).toFixed(0)} KB` : `${(Number(n) / 1048576).toFixed(1)} MB`);
