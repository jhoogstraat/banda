// What is said about pull requests (GitLab: merge requests) everywhere: the header chip, sidebar rows, team cards,
// the chat line and the Pull request tab. Shared with the mobile app; how they look on the web is in pullrequest-looks.ts.
import {
	ChecksState,
	Mergeable,
	PullState,
	ReviewState,
	type PullRequest,
	type PullRequestCheck,
	type PullRequestChanged,
	type PullRequestComment,
	type PullRequestSummary
} from './gen/banda/v1/banda_pb.js';

export const pullLabels: Record<PullState, string> = {
	[PullState.UNSPECIFIED]: 'Open',
	[PullState.OPEN]: 'Open',
	[PullState.DRAFT]: 'Draft',
	[PullState.MERGED]: 'Merged',
	[PullState.CLOSED]: 'Closed'
};

export const checkLabels: Record<ChecksState, string> = {
	[ChecksState.UNSPECIFIED]: 'No checks',
	[ChecksState.PENDING]: 'Running',
	[ChecksState.PASSING]: 'Passed',
	[ChecksState.FAILING]: 'Failed',
	[ChecksState.SKIPPED]: 'Skipped'
};

export const reviewLabels: Record<ReviewState, string> = {
	[ReviewState.UNSPECIFIED]: '',
	[ReviewState.REQUESTED]: 'Review requested',
	[ReviewState.APPROVED]: 'Approved',
	[ReviewState.CHANGES_REQUESTED]: 'Changes requested',
	[ReviewState.COMMENTED]: 'Commented'
};

/** "pull request" or "merge request", and its short form and number prefix. */
export const noun = (forge: string) => (forge === 'gitlab' ? 'merge request' : 'pull request');
export const short = (forge: string) => (forge === 'gitlab' ? 'MR' : 'PR');
export const ref = (p: PullRequestSummary) => `${p.forge === 'gitlab' ? '!' : '#'}${p.number}`;

/** Open or draft: what can still change. */
export const live = (p: PullRequestSummary) => p.state === PullState.OPEN || p.state === PullState.DRAFT;

/** One line for a tooltip or label: "PR #12 · Open · checks failed · approved · conflicts". */
export function describe(p: PullRequestSummary): string {
	const parts = [`${short(p.forge)} ${ref(p)}`, pullLabels[p.state]];
	if (live(p)) {
		if (p.checks === ChecksState.FAILING) parts.push('checks failed');
		else if (p.checks === ChecksState.PENDING) parts.push('checks running');
		else if (p.checks === ChecksState.PASSING) parts.push('checks passed');
		if (reviewLabels[p.review]) parts.push(reviewLabels[p.review].toLowerCase());
		if (p.mergeable === Mergeable.CONFLICTS) parts.push('conflicts');
	}
	return parts.join(' · ');
}

/** "2 of 5 failing", "1 of 3 running", "All 4 passed", "No checks reported". */
export function checksSummary(checks: PullRequestCheck[]): string {
	if (!checks.length) return 'No checks reported';
	const n = (s: ChecksState) => checks.filter((c) => c.state === s).length;
	if (n(ChecksState.FAILING)) return `${n(ChecksState.FAILING)} of ${checks.length} failing`;
	if (n(ChecksState.PENDING)) return `${n(ChecksState.PENDING)} of ${checks.length} running`;
	return n(ChecksState.SKIPPED) ? `${n(ChecksState.PASSING)} passed, ${n(ChecksState.SKIPPED)} skipped` : `All ${checks.length} passed`;
}

/** The chat line for a change, by a person (`by`) or the forge (empty): "Alice opened pull request #12", "Checks failed on pull request #12". */
export function changeText(c: PullRequestChanged, by = ''): string {
	const p = c.pullRequest!;
	const it = `${noun(p.forge)} ${ref(p)}`;
	const It = it[0].toUpperCase() + it.slice(1);
	const byWhom = by ? ` by ${by}` : '';
	switch (c.change) {
		case 'opened':
			return `${by || 'Someone'} opened ${it}`;
		case 'linked':
			return by ? `${by} linked ${it}` : `${It} on this branch was linked`;
		case 'ready':
			return `${It} was marked ready for review${byWhom}`;
		case 'draft':
			return `${It} was made a draft${byWhom}`;
		case 'checks_failed':
			return `Checks failed on ${it}`;
		case 'checks_passed':
			return `Checks pass again on ${it}`;
		case 'approved':
			return `${It} was approved`;
		case 'changes_requested':
			return `Changes requested on ${it}`;
		case 'merged':
			return `${It} was merged${byWhom}`;
		case 'closed':
			return `${It} was closed${byWhom}`;
		case 'reopened':
			return `${It} was reopened${byWhom}`;
	}
	return `${It} changed`;
}

/** "3m 20s" between two dates, or since the start while running. */
export function duration(start?: Date, end?: Date): string {
	if (!start) return '';
	const s = Math.max(0, Math.round(((end ?? new Date()).getTime() - start.getTime()) / 1000));
	return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** The logins typed for a review: comma- or space-separated, an @ allowed. */
export const logins = (s: string) => s.split(/[\s,]+/).map((l) => l.replace(/^@/, '')).filter(Boolean);

/** Whether it can be merged, in words. */
export function mergeText(pr: PullRequest): string {
	const mergeable = pr.summary?.mergeable;
	if (mergeable === Mergeable.CONFLICTS) return `Conflicts with ${pr.baseBranch}: the agent can resolve them`;
	if (mergeable === Mergeable.BLOCKED) return pr.mergeDetail || 'Blocked by the repository’s rules';
	if (mergeable === Mergeable.CLEAN) return `No conflicts with ${pr.baseBranch}`;
	return 'The forge is still checking for conflicts';
}

export const methodLabels: Record<string, string> = { merge: 'Merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge' };

/** Review comments thread under their first comment; everything else is in time order. */
export function conversation(comments: PullRequestComment[]) {
	const replies = new Map<string, PullRequestComment[]>();
	for (const c of comments) if (c.replyTo) replies.set(c.replyTo, [...(replies.get(c.replyTo) ?? []), c]);
	return comments.filter((c) => !c.replyTo).map((c) => ({ c, replies: replies.get(c.id) ?? [] }));
}

/** The end of a comment's diff hunk: the lines it is about. */
export const lastLines = (hunk: string) => hunk.split('\n').slice(-4).join('\n');
