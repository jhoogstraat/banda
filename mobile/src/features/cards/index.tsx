import type { Item } from '@web/events.ts';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import type { Act } from './answer';
import { PermissionCard } from './permission';
import { QuestionCard } from './question';
import { TurnCard } from './turn';

export type { Act } from './answer';
export { Bubble } from './bubble';
export { Hold } from './hold';
export { EditLines, Output } from './lines';
export { MentionText } from './mention-text';

/** A request that waits on a person, as the chat and Decisions both show it: a tool to allow, a plan, questions, a teammate's turn. */
export function RequestCard({ item, thread, act }: { item: Extract<Item, { kind: 'permission' | 'request' }>; thread: Thread; act: Act }) {
	if (item.kind === 'request') return <TurnCard item={item} thread={thread} act={act} />;
	if (item.req.toolName === 'AskUserQuestion') return <QuestionCard item={item} thread={thread} act={act} />;
	return <PermissionCard item={item} thread={thread} act={act} />;
}
