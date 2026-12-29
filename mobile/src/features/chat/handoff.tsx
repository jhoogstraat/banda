import { StyleSheet } from 'react-native';
import { clock, handoffOutcome } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { MentionText, Waiting } from '@/features/cards';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { Button, Card, ErrorText, Icon, Note, Row, Text, useCall } from '@/ui';
import { useOpen } from './open';

/** The owner offered the thread to a teammate, who takes it over or doesn't. */
export function Handoff({ item: { actor, offer, resolved, time } }: { item: Extract<Item, { kind: 'handoff' }> }) {
	const { id: threadId, state } = useOpen();
	const { busy, running, error, run } = useCall();
	const { me, name } = usePeople();
	const { offeredTo, briefing, ownerId } = useStore(state, ({ thread: t }) => ({ offeredTo: t?.handoffTo, briefing: t?.status === Status.WORKING, ownerId: t?.ownerId }));
	const from = name(actor);
	const to = name(offer.toUserId);
	const pending = !resolved && offeredTo === offer.toUserId;
	const mine = pending && me?.id === offer.toUserId;
	const no = (title: string) => (
		<Button title={title} icon="xmark" wide disabled={busy} busy={running === 'decline'} onPress={() => run(() => api.handoffAnswer({ threadId }), { key: 'decline', stay: true })} />
	);
	return (
		<Card waiting={mine} role="group" aria-label={`Handoff to ${to}`}>
			<Row top>
				<Icon name="person.2" size={16} tone="muted" style={styles.icon} />
				<Text kind="callout" fill>
					<Text kind="callout" weight="600">{from}</Text> handed this thread to <Text kind="callout" weight="600">{to}</Text>
				</Text>
				<Text kind="foot" tone="muted">
					{clock(time)}
				</Text>
			</Row>
			{!!offer.note && (
				<Text>
					<MentionText text={offer.note} />
				</Text>
			)}
			{!!offer.noBriefing && <Note text={`No briefing: ${offer.noBriefing}.`} />}
			{resolved && <Note text={handoffOutcome(offer, resolved, name)} />}
			{mine && (
				<>
					{briefing && <Waiting text="The agent is writing your briefing" />}
					<Button title="Accept" icon="checkmark" look="attention" wide disabled={briefing || busy} busy={running === 'accept'} onPress={() => run(() => api.handoffAnswer({ threadId, accept: true }), { key: 'accept', stay: true })} />
					{no('Decline')}
					<Text kind="foot" tone="muted">
						Its next turns run on your Claude subscription, with your secrets. The files and hooks in its environment come from {from}’s agent and will run with your accounts.
					</Text>
				</>
			)}
			{pending && !mine && (
				<>
					<Waiting text={`Waiting for ${to} to accept`} />
					{me?.id === ownerId && no('Cancel handoff')}
				</>
			)}
			<ErrorText text={error} />
		</Card>
	);
}

const styles = StyleSheet.create({ icon: { paddingTop: 2 } });
