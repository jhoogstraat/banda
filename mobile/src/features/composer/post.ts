// What a post does before it is sent, and what becomes of one that failed. Plain functions, checked by post.check.ts.
import type { Compose } from '@/state/compose';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';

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

/** A message that didn't go out is back in the box, before what was written since. */
export const putBack = (now: Compose, sent: Compose): Compose => ({
	text: now.text.trim() && sent.text ? `${sent.text}\n${now.text}` : sent.text || now.text,
	files: [...sent.files, ...now.files],
	review: [...sent.review, ...now.review]
});
