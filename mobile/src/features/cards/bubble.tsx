import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { clock } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { usePeople } from '@/state/inbox';
import { Avatar, Button, color, haptic, hairline, Held, radius, SelectText, space, Text, touch, type HeldAction } from '@/ui';
import { MentionText } from './mention-text';
import { ReviewComments } from './review';
import { SentFiles } from './sent-files';

type Message = Extract<Item, { kind: 'message' | 'request' }>;

/**
 * What a person wrote: mine on the right, a teammate's on the left with face and name. `under` says what became of it.
 * On a subscription a teammate's @agent post starts nothing (Anthropic's terms): it proposes a prompt, which only the
 * owner can put into their own composer to edit and send as theirs (`onDraft`).
 */
export function Bubble({ item, threadId, under, onDraft }: { item: Message; threadId: string; under?: string; onDraft?: () => void }) {
	const { me, name } = usePeople();
	const mine = item.actor === me?.id;
	const who = name(item.actor);
	const person = !item.actor.startsWith('agent:');
	const proposal = item.kind === 'message' && item.proposal;
	const [selecting, setSelecting] = useState(false);
	const profile = () => router.push({ pathname: '/u/[id]', params: { id: item.actor } });

	const actions: HeldAction[] = [];
	if (item.text) actions.push({ title: 'Copy', icon: 'doc.on.doc', run: () => copy(item.text) }, { title: 'Select text', icon: 'selection.pin.in.out', run: () => setSelecting(true) });
	if (onDraft) actions.push({ title: 'Use as draft', icon: 'square.and.pencil', run: onDraft });
	if (person && !mine) actions.push({ title: `Open ${who}’s page`, icon: 'person.crop.circle', run: profile });
	return (
		<View style={[styles.message, mine ? styles.mine : styles.theirs]}>
			{!mine && (
				<Pressable accessibilityRole={person ? 'link' : undefined} accessibilityLabel={who} disabled={!person} onPress={profile} hitSlop={8} style={styles.name}>
					<Avatar name={who} size={24} />
					<Text kind="sub" weight="600" numberOfLines={1} style={styles.shrink}>
						{who}
					</Text>
					<Text kind="foot" tone="muted" numberOfLines={1}>
						{proposal && 'suggests a prompt · '}
						{clock(item.time)}
					</Text>
				</Pressable>
			)}
			{(!!item.text || proposal) && (
				<Held actions={actions} style={[styles.bubble, mine ? styles.myBubble : styles.theirBubble, proposal && styles.proposal]}>
					<Text tone={item.text ? 'default' : 'muted'}>{item.text ? <MentionText text={item.text} /> : `The ${item.review.length ? 'comments' : 'files'} below`}</Text>
				</Held>
			)}
			{selecting && <SelectText text={item.text} onClose={() => setSelecting(false)} />}
			{item.attachments.length > 0 && <SentFiles files={item.attachments} end={mine} />}
			<ReviewComments review={item.review} threadId={threadId} />
			{onDraft && <Button title="Use as draft" icon="square.and.pencil" small onPress={onDraft} accessibilityHint="Put it in your message box to edit and send as yours" />}
			{(mine || !!under) && (
				<Text kind="foot" tone="muted" style={mine && styles.end}>
					{[mine && clock(item.time), under].filter(Boolean).join(' · ')}
				</Text>
			)}
		</View>
	);
}

function copy(text: string) {
	Clipboard.setStringAsync(text);
	haptic.done();
}

const styles = StyleSheet.create({
	message: { gap: 6 },
	mine: { alignItems: 'flex-end' },
	theirs: { alignItems: 'flex-start' },
	name: { flexDirection: 'row', alignItems: 'center', gap: space.s, maxWidth: '100%' },
	shrink: { flexShrink: 1 },
	bubble: { maxWidth: '88%', minHeight: touch, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.l, borderCurve: 'continuous' },
	myBubble: { backgroundColor: color.muted },
	theirBubble: { backgroundColor: color.card, borderWidth: hairline, borderColor: color.border },
	// It hasn't gone to the agent yet, so for everyone it reads as a draft.
	proposal: { backgroundColor: undefined, borderWidth: 1, borderStyle: 'dashed', borderColor: color.mutedFg },
	end: { textAlign: 'right' }
});
