import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { FormScroll } from './form-scroll';
import { message, reviewText } from '@web/compose.ts';
import { api } from '@/api/client';
import { ReviewComment } from '@/features/cards';
import { composeOf, useDraft } from '@/state/compose';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { isOwner, useThread } from '@/state/thread';
import { Bar, barAction, Button, color, confirm, Empty, ErrorText, Field, gutter, radius, Row, sheet, space, Switch, Text, touch, useCall } from '@/ui';

/** The pending comments and what to say with them, posted as one message. */
export function ReviewSheet({ id }: { id: string }) {
	const open = useThread(id);
	const compose = composeOf(id);
	const pending = useStore(compose, (c) => c.review);
	const owner = useStore(open.state, (s) => isOwner(s.thread));
	const { users, me } = usePeople();
	const [summary, setSummary, summarized] = useDraft(`${id}.summary`);
	// On for the owner. A teammate's is a turn request, or on a subscription a proposal.
	const [asks, setAsks] = useState<boolean>();
	const ask = asks ?? owner;
	const { busy, error, run } = useCall();

	const send = () =>
		run(async () => {
			await api.sendMessage({ threadId: id, message: message(reviewText(summary, ask), pending, users, me?.id) });
			compose.set({ review: compose.get().review.filter((c) => !pending.includes(c)) }); // one added meanwhile stays
			summarized();
		}, { then: () => router.back() });
	const discard = async () => {
		if (!(await confirm('Discard the review?', `${pending.length} comment${pending.length > 1 ? 's' : ''} will be deleted.`, 'Discard', true))) return;
		compose.set({ review: [] });
		summarized();
		router.back();
	};

	if (!pending.length) return <Empty icon="text.bubble" title="No pending comments" text="Tap a line of the changes to comment on it." />;
	return (
		<FormScroll style={styles.page}>
			<Stack.Screen options={{ title: 'Review' }} />
			<Bar placement="right">
				{barAction({ title: 'Send review', disabled: busy, run: send })}
			</Bar>
			<ErrorText text={error} />
			<Field multiline value={summary} onChangeText={setSummary} placeholder="Summary (optional)" accessibilityLabel="Summary" style={styles.summary} />
			<Row style={styles.ask}>
				<Text fill>Ask @agent</Text>
				<Switch label="Ask @agent" on={ask} onChange={setAsks} />
			</Row>
			{pending.map((c, i) => (
				<ReviewComment key={i} comment={c} hint="Edits the comment" href={{ pathname: '/t/[id]/[sheet]', params: { sheet: 'comment', id, index: String(i) } }} onRemove={() => compose.set({ review: pending.filter((_, j) => j !== i) })} />
			))}
			<Button look="plain" tone="destructive" title="Discard" onPress={discard} disabled={busy} />
		</FormScroll>
	);
}

const styles = sheet(() => ({
	page: { padding: gutter, gap: space.m },
	summary: { backgroundColor: color.card },
	ask: { minHeight: touch, paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.card }
}));
