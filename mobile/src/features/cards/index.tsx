import type { Item } from '@web/events.ts';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { PermissionCard } from './permission';
import { QuestionCard } from './question';
import { TurnCard } from './turn';

export { Spinner, Waiting } from './answer';
export { Bubble } from './bubble';
export { EditLines, Output } from './lines';
export { MentionText } from './mention-text';
export { ReviewComment } from './review';

/** A request that waits on a person, as the chat and Decisions both show it: a tool to allow, a plan, questions, a teammate's turn. */
export function RequestCard({ item, thread }: { item: Extract<Item, { kind: 'permission' | 'request' }>; thread: Thread }) {
	if (item.kind === 'request') return <TurnCard item={item} thread={thread} />;
	if (item.req.toolName === 'AskUserQuestion') return <QuestionCard item={item} thread={thread} />;
	return <PermissionCard item={item} thread={thread} />;
}
