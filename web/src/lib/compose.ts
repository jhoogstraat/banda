// What the composer says and what a post becomes. Shared with the mobile app.
import type { Comment } from './diff';
import { Mode, type AgentRetrying, type SlashCommand, type Thread, type User } from './gen/banda/v1/banda_pb.js';

/** Claude Code retrying a failed request to Anthropic, in the CLI's own categories. */
export function retryText(r?: AgentRetrying) {
	if (!r) return '';
	const why =
		{ overloaded: 'Anthropic is overloaded', rate_limit: 'Anthropic is rate limiting requests', server_error: `Anthropic had a server error (${r.errorStatus})` }[r.error] ??
		(r.errorStatus ? `Anthropic answered ${r.errorStatus}` : 'Can’t reach Anthropic');
	return `${why} · retrying ${r.attempt}/${r.maxRetries}`;
}

/** Says what a post does here: the owner's starts a turn in agent mode; in chat mode, and for teammates, only @agent does.
 *  On a subscription only the owner runs the agent (Anthropic's terms): teammates propose prompts, which the owner may
 *  use as a draft of their own, and fork for their own work. */
export function placeholder(thread: Thread | undefined, owner: boolean, name: (id: string) => string) {
	if (!thread) return 'Message…';
	if (!owner && !thread.teammateTurns) return `Only ${name(thread.ownerId)} runs the agent. Suggest a prompt with @agent, or Fork for your own task.`;
	if (!owner) return `Reply to ${name(thread.ownerId)} — @agent to ${thread.trusted ? 'ask the agent' : 'request a turn'}`;
	return thread.mode === Mode.CHAT ? 'Message the team — @agent to ask the agent' : 'Ask the agent…';
}

/** "Alice is typing…", '' for nobody. */
export const typingText = (names: string[]) =>
	names.length > 2 ? `${names.length} people are typing…` : names.length ? `${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} typing…` : '';

/** A post: who and what it mentions is read from its text. */
export function message(text: string, review: Comment[], users: User[], me?: string) {
	const all = [text, ...review.map((c) => c.body)].join('\n');
	return {
		text,
		review,
		mentionsAgent: /@agent\b/.test(text),
		// Typed or picked from the popup: anyone whose @name is in the text.
		mentionedUserIds: users.filter((u) => u.id !== me && all.includes('@' + u.name)).map((u) => u.id)
	};
}

/** A review's text: with `ask`, it asks @agent. */
export function reviewText(summary: string, ask: boolean) {
	const text = summary.trim();
	return ask && !/@agent\b/.test(text) ? `@agent ${text || 'please address these review comments.'}` : text;
}

/** What can complete the word being typed: the agent (no id) or a person, or one of the agent's slash commands. */
export type Suggestion = { id?: string; name: string; slash?: SlashCommand };

/** Suggestions for the text before the caret: commands after a "/" at the start, people after an "@" (names may contain spaces). */
export function suggest(before: string, commands: SlashCommand[], people: User[]): Suggestion[] {
	const slash = /^\/(\S*)$/.exec(before)?.[1];
	if (slash !== undefined) {
		if (commands.some((c) => c.name === slash)) return []; // typed in full: Enter sends it
		return commands.filter((c) => c.name.startsWith(slash)).map((c) => ({ name: c.name, slash: c }));
	}
	const query = /(?:^|\s)@([^@\n]*)$/.exec(before)?.[1].toLowerCase();
	if (query === undefined) return [];
	return [{ name: 'agent' }, ...people.map(({ id, name }) => ({ id, name }))].filter((o) => o.name.toLowerCase().startsWith(query));
}

/** The text with a suggestion in place of what was typed for it before the caret, and where the caret goes. */
export function complete(text: string, caret: number, { name, slash }: Suggestion) {
	const before = text.slice(0, caret);
	const done = slash ? `/${name} ` : `${before.slice(0, before.lastIndexOf('@'))}@${name} `;
	return { text: done + text.slice(caret), caret: done.length };
}

type Writing = {
	text: string;
	owner: boolean;
	/** The thread is in chat mode. */
	chat: boolean;
	/** The text names a person. */
	person: boolean;
	/** The owner's name. */
	theirs: string;
};

/** What the text being written will do, where the box doesn't say it already: the placeholder is gone once there is text. */
export function outcome(t: Pick<Thread, 'teammateTurns' | 'trusted'>, { text, owner, chat, person, theirs }: Writing) {
	const agent = /@agent\b/.test(text);
	if (!text.trim()) return '';
	if (!owner) {
		if (!agent) return '';
		if (!t.teammateTurns) return `Suggests this prompt to ${theirs}`;
		return t.trusted ? 'Asks the agent right away' : `Asks ${theirs} to run this turn`;
	}
	if (agent) return chat ? 'Asks the agent' : '';
	// The API starts no turn for these (thread.Send): the thread becomes a conversation.
	return chat ? 'Goes to the team. Add @agent to ask the agent.' : person ? 'Goes to the team, not the agent. Add @agent to ask it too.' : '';
}

type Box = { text: string; files: unknown[]; review: Comment[] };

/** A message that didn't go out is back in the box, before what was written since. */
export const putBack = <T extends Box>(now: T, sent: T): T => ({
	...now,
	text: now.text.trim() && sent.text ? `${sent.text}\n${now.text}` : sent.text || now.text,
	files: [...sent.files, ...now.files],
	review: [...sent.review, ...now.review]
});

/** A text cut where it mentions the agent or one of `names`: every second part is a mention. */
export function mentions(text: string, names: string[]) {
	const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// Longest names first, so "@bobby" is not cut at "@bob".
	const known = names.filter(Boolean).sort((a, b) => b.length - a.length).map(escape);
	return text.split(new RegExp(`(@(?:${['agent\\b', ...known].join('|')}))`));
}
