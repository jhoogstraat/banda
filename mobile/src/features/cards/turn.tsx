import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { clock, requestOutcome } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import type { Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { Avatar, Button, Card, ErrorText, Field, space, Text, useCall } from '@/ui';
import { WaitingFor } from './answer';
import { Bubble } from './bubble';
import { MentionText } from './mention-text';
import { ReviewComments } from './review';
import { SentFiles } from './sent-files';

/** A teammate asks the agent something in my thread: I approve it, it runs on my key. */
export function TurnCard({ item, thread }: { item: Extract<Item, { kind: 'request' }>; thread: Thread }) {
	const { me, name } = usePeople();
	const { busy, error, run } = useCall();
	const [note, setNote] = useState('');
	const [noting, setNoting] = useState(false);
	const threadId = thread.id;
	const who = name(item.actor);
	if (item.resolved) return <Bubble item={item} threadId={threadId} under={requestOutcome(item.resolved, name)} />;

	const mine = thread.ownerId === me?.id;
	const decline = () => run(() => api.resolveTurn({ threadId, requestSeq: item.seq, note }), { stay: true });
	return (
		<Card waiting={mine} role="group" aria-label={`${who} asks the agent`}>
			<View style={styles.head}>
				<Avatar name={who} size={24} />
				<Text kind="callout" style={styles.who}>
					<Text kind="callout" weight="600">
						{who}
					</Text>{' '}
					asks the agent
				</Text>
				<Text kind="foot" tone="muted">
					{clock(item.time)}
				</Text>
			</View>
			{!!item.text && (
				<Text>
					<MentionText text={item.text} />
				</Text>
			)}
			{item.attachments.length > 0 && <SentFiles files={item.attachments} />}
			<ReviewComments review={item.review} threadId={threadId} />
			{mine ? (
				<>
					<Button title="Approve" icon="checkmark" look="attention" wide busy={busy} onPress={() => run(() => api.resolveTurn({ threadId, requestSeq: item.seq, approve: true }), { stay: true })} />
					{noting && <Field value={note} onChangeText={setNote} autoFocus placeholder="Why not? Sent with the decline." accessibilityLabel="Decline note" returnKeyType="send" onSubmitEditing={decline} />}
					<View style={styles.row}>
						<Button title="Decline" icon="xmark" disabled={busy} onPress={decline} style={styles.grow} />
						{!noting && <Button title="Add a note" disabled={busy} accessibilityLabel="Add a note to the decline" onPress={() => setNoting(true)} style={styles.grow} />}
					</View>
					<ErrorText text={error} />
					<Text kind="foot" tone="muted">
						Runs on your API key, in this thread's environment.
					</Text>
				</>
			) : (
				<WaitingFor text={`Waiting for ${name(thread.ownerId)} to approve`} />
			)}
		</Card>
	);
}

const styles = StyleSheet.create({
	head: { flexDirection: 'row', alignItems: 'center', gap: space.s },
	who: { flex: 1 },
	row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
	grow: { flexGrow: 1 }
});
