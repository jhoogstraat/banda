import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition, ReduceMotion } from 'react-native-reanimated';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router } from 'expo-router';
import { errorText } from '@/api/client';
import { RequestCard } from '@/features/cards';
import { inbox, usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { apply, newChat, type Item } from '@web/events.ts';
import { ago } from '@web/format.ts';
import type { Decision } from '@web/gen/banda/v1/banda_pb.js';
import { projectName } from '@web/projects.ts';
import { Avatar, Button, Empty, ErrorText, gutter, haptic, LoadState, Row, space } from '@/ui';

const key = (d: Decision) => `${d.request!.threadId}#${d.request!.seq}`;

/** The request as the chat's reducer reads it: its card is the chat's own. */
function itemOf(d: Decision) {
	const chat = newChat();
	apply(chat, d.request!);
	return chat.items[0] as Extract<Item, { kind: 'permission' | 'request' }>;
}

/** Every pending decision in the threads I can decide, oldest first, live. Answering here is answering in the thread. */
export function DecisionsScreen() {
	const { decisions, ready, error: loadError, now } = useStore(inbox, (s) => s);
	const { me, name } = usePeople();
	// Answered here: gone at once, before the stream drops them.
	const [done, setDone] = useState<string[]>([]);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const list = decisions.filter((d) => !done.includes(key(d)));

	const act = (k: string) => async (call: Promise<unknown>) => {
		try {
			await call;
			haptic.done();
			setDone((all) => [...all, k]);
			return true;
		} catch (e) {
			haptic.failed();
			setErrors((all) => ({ ...all, [k]: errorText(e) }));
			return false;
		}
	};

	return (
		<KeyboardAwareScrollView contentInsetAdjustmentBehavior="automatic" bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
			{!list.length &&
				(ready ? (
					<Empty icon="hand.raised" title="Nothing to decide" text="Permission requests, plans and teammates’ turn requests show up here as they come.">
						<Button title="Go to your threads" onPress={() => router.navigate('/threads')} />
					</Empty>
				) : (
					<LoadState error={loadError} />
				))}
			{list.map((d) => {
				const t = d.thread!;
				const mine = t.ownerId === me?.id;
				return (
					<Animated.View key={key(d)} entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(140).reduceMotion(ReduceMotion.System)} layout={LinearTransition.duration(220).reduceMotion(ReduceMotion.System)}>
						<Row
							title={t.title || 'Untitled thread'}
							subtitle={[!mine && `${name(t.ownerId)}’s thread`, projectName(t.repoUrl)].filter(Boolean).join(' · ')}
							leading={mine ? undefined : <Avatar name={name(t.ownerId)} />}
							trailing={ago(d.request!.time, now)}
							chevron
							accessibilityLabel={`Decision in ${t.title || 'Untitled thread'}`}
							onPress={() => router.push(`/t/${t.id}?seq=${d.request!.seq}`)}
						/>
						<View style={styles.card}>
							<RequestCard item={itemOf(d)} thread={t} act={act(key(d))} />
							<ErrorText text={errors[key(d)]} />
						</View>
					</Animated.View>
				);
			})}
		</KeyboardAwareScrollView>
	);
}

const styles = StyleSheet.create({
	page: { paddingBottom: space.xl, gap: space.l },
	card: { paddingHorizontal: gutter, gap: space.s }
});
