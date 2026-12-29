import { StyleSheet, View } from 'react-native';
import { clock } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { Status } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { MentionText } from '@/features/cards';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { Button, Card, ErrorText, Icon, Note, space, Text, useCall } from '@/ui';
import { Spinner } from './fold';
import { useOpen } from './open';

/** The owner offered the thread to a teammate, who takes it over or doesn't. */
export function Handoff({ item }: { item: Extract<Item, { kind: 'handoff' }> }) {
	const open = useOpen();
	const threadId = open.id;
	const { busy, running, error, run } = useCall();
	const { me, name } = usePeople();
	const { offeredTo, status, ownerId } = useStore(open.state, ({ thread: t }) => ({ offeredTo: t?.handoffTo, status: t?.status, ownerId: t?.ownerId }));
	const { offer, resolved: r } = item;
	const from = name(item.actor);
	const to = name(offer.toUserId);
	const pending = !r && offeredTo === offer.toUserId;
	const mine = pending && me?.id === offer.toUserId;
	const briefing = status === Status.WORKING;
	return (
		<Card waiting={mine} role="group" aria-label={`Handoff to ${to}`}>
			<View style={styles.head}>
				<Icon name="person.2" size={16} tone="muted" style={styles.icon} />
				<Text kind="callout" style={styles.text}>
					<Text kind="callout" weight="600">{from}</Text> handed this thread to <Text kind="callout" weight="600">{to}</Text>
				</Text>
				<Text kind="foot" tone="muted">{clock(item.time)}</Text>
			</View>
			{!!offer.note && (
				<Text>
					<MentionText text={offer.note} />
				</Text>
			)}
			{!!offer.noBriefing && <Note text={`No briefing: ${offer.noBriefing}.`} />}
			{r && <Note text={`${name(r.by)} ${r.accepted ? 'accepted' : r.by === offer.toUserId ? 'declined' : 'cancelled the handoff'}`} />}
			{mine && (
				<>
					{briefing && <Wait text="The agent is writing your briefing" />}
					<Button title="Accept" icon="checkmark" look="attention" wide disabled={briefing || busy} busy={running === 'accept'} onPress={() => run(() => api.handoffAccept({ threadId }), { key: 'accept', stay: true })} />
					<Button title="Decline" icon="xmark" wide disabled={busy} busy={running === 'decline'} onPress={() => run(() => api.handoffDecline({ threadId }), { key: 'decline', stay: true })} />
					<Text kind="foot" tone="muted">
						Its next turns run on your Claude subscription, with your secrets. The files and hooks in its environment come from {from}’s agent and will run with your accounts.
					</Text>
				</>
			)}
			{pending && !mine && (
				<>
					<Wait text={`Waiting for ${to} to accept`} />
					{me?.id === ownerId && <Button title="Cancel handoff" icon="xmark" wide disabled={busy} busy={running === 'decline'} onPress={() => run(() => api.handoffDecline({ threadId }), { key: 'decline', stay: true })} />}
				</>
			)}
			<ErrorText text={error} />
		</Card>
	);
}

const Wait = ({ text }: { text: string }) => (
	<View style={styles.head}>
		<Spinner />
		<Text kind="sub" tone="muted" style={styles.text}>
			{text}
		</Text>
	</View>
);

const styles = StyleSheet.create({
	head: { flexDirection: 'row', gap: space.s },
	icon: { paddingTop: 2 },
	text: { flex: 1 }
});
