import { clock, requestOutcome } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { Avatar, Button, Card, Row, Text, useCall } from '@/ui';
import { Answer, Waiting } from './answer';
import { Bubble } from './bubble';
import { MentionText } from './mention-text';
import { ReviewComments } from './review';
import { SentFiles } from './sent-files';

/** A teammate asks the agent something in my thread: I approve it, it runs on my key. */
export function TurnCard({ item, thread }: { item: Extract<Item, { kind: 'request' }>; thread: Thread }) {
	const { me, name } = usePeople();
	const { busy, error, run } = useCall();
	const threadId = thread.id;
	const who = name(item.actor);
	if (item.resolved) return <Bubble item={item} threadId={threadId} under={requestOutcome(item.resolved, name)} />;

	const mine = thread.ownerId === me?.id;
	const resolve = (how: { approve?: boolean; note?: string }) => run(() => api.resolveTurn({ threadId, requestSeq: item.seq, ...how }), { stay: true });
	return (
		<Card waiting={mine} role="group" aria-label={`${who} asks the agent`}>
			<Row>
				<Avatar name={who} size={24} />
				<Text kind="callout" fill>
					<Text kind="callout" weight="600">{who}</Text> asks the agent
				</Text>
				<Text kind="foot" tone="muted">
					{clock(item.time)}
				</Text>
			</Row>
			{!!item.text && (
				<Text>
					<MentionText text={item.text} />
				</Text>
			)}
			{item.attachments.length > 0 && <SentFiles files={item.attachments} />}
			<ReviewComments review={item.review} threadId={threadId} />
			{mine ? (
				<>
					<Answer busy={busy} error={error} no="Decline" hint="Why not? Sent with the decline." onNo={(note) => resolve({ note })}>
						<Button title="Approve" icon="checkmark" look="attention" wide busy={busy} onPress={() => resolve({ approve: true })} />
					</Answer>
					<Text kind="foot" tone="muted">
						Runs on your API key, in this thread's environment.
					</Text>
				</>
			) : (
				<Waiting text={`Waiting for ${name(thread.ownerId)} to approve`} />
			)}
		</Card>
	);
}
