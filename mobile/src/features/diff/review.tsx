import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { message, reviewText } from '@web/compose.ts';
import { where } from '@web/diff.ts';
import { api } from '@/api/client';
import { composeOf, useDraft } from '@/state/compose';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { isOwner, useThread } from '@/state/thread';
import { Button, color, confirm, Empty, ErrorText, Field, gutter, IconButton, radius, Separator, space, Text, touch } from '@/ui';
import { useSubmit } from '@/ui/use-submit';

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
	const { busy, error, submit } = useSubmit();

	const send = () =>
		submit(async () => {
			await api.sendMessage({ threadId: id, message: message(reviewText(summary, ask), pending, users, me?.id) });
			compose.set({ review: compose.get().review.filter((c) => !pending.includes(c)) }); // one added meanwhile stays
			summarized();
			open.refresh();
		}, () => router.back());
	const discard = async () => {
		if (!(await confirm('Discard the review?', `${pending.length} comment${pending.length > 1 ? 's' : ''} will be deleted.`, 'Discard', true))) return;
		compose.set({ review: [] });
		summarized();
		router.back();
	};

	if (!pending.length) return <Empty icon="text.bubble" title="No pending comments" text="Tap a line of the changes to comment on it." />;
	return (
		<ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
			<Stack.Screen options={{ title: 'Review' }} />
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button variant="done" disabled={busy} onPress={send}>
					Send review
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<ErrorText text={error} />
			<Field multiline value={summary} onChangeText={setSummary} placeholder="Summary (optional)" accessibilityLabel="Summary" style={styles.summary} />
			<View style={styles.ask}>
				<Text style={styles.grow}>Ask @agent</Text>
				<Switch value={ask} onValueChange={setAsks} accessibilityLabel="Ask @agent" />
			</View>
			<View style={styles.list}>
				{pending.map((c, i) => (
					<View key={i}>
						{i > 0 && <Separator inset={space.m} />}
						<View style={styles.item}>
							<Pressable accessibilityRole="button" accessibilityHint="Edits the comment" style={styles.grow} onPress={() => router.push({ pathname: '/t/[id]/comment', params: { id, index: String(i) } })}>
								<Text kind="foot" tone="muted" numberOfLines={1} ellipsizeMode="head">
									{where(c)}
								</Text>
								<Text kind="sub">{c.body}</Text>
							</Pressable>
							<IconButton icon="xmark" label="Remove the comment" size={14} tone="muted" onPress={() => compose.set({ review: pending.filter((_, j) => j !== i) })} />
						</View>
					</View>
				))}
			</View>
			<Button look="plain" tone="destructive" title="Discard" onPress={discard} disabled={busy} />
		</ScrollView>
	);
}

const styles = StyleSheet.create({
	page: { padding: gutter, gap: space.m },
	summary: { backgroundColor: color.card },
	ask: { flexDirection: 'row', alignItems: 'center', minHeight: touch, paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.card },
	list: { borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.card },
	item: { flexDirection: 'row', alignItems: 'center', gap: space.s, padding: space.m, paddingRight: space.s },
	grow: { flex: 1 }
});
