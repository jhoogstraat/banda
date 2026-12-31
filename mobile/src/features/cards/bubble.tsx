import { useState } from 'react';
import { router, type Href } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { clock, switchText } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { usePeople } from '@/state/inbox';
import { Avatar, Button, color, Column, hairline, haptic, Held, type HeldAction, Icon, radius, Row, SelectText, sheet, space, Tap, Text, touch } from '@/ui';
import { MentionText } from './mention-text';
import { ReviewComments } from './review';
import { SentFiles } from './sent-files';

type Message = Extract<Item, { kind: 'message' | 'request' }>;
type Props = {
	item: Message;
	threadId: string;
	under?: string;
	onDraft?: () => void;
	onSend?: () => void;
	sending?: boolean;
	/** The agent can take a message now. */
	canSend?: boolean;
};

/**
 * What a person wrote: mine on the right, a teammate's on the left with face and name. `under` says what became of it.
 * On a subscription a teammate's @agent post starts nothing (Anthropic's terms): it proposes a prompt, which only the
 * owner can send as theirs, as it is (`onSend`) or edited in their own composer (`onDraft`).
 */
export function Bubble({ item, threadId, under, onDraft, onSend, sending, canSend = true }: Props) {
	const { me, name } = usePeople();
	const mine = item.actor === me?.id;
	const who = name(item.actor);
	const person = !item.actor.startsWith('agent:');
	const proposal = item.kind === 'message' && item.proposal;
	const teamOnly = item.kind === 'message' && item.teamOnly;
	const [selecting, setSelecting] = useState(false);
	// The model or thinking level the agent runs on from here; a teammate's request gets it with the owner's approval.
	const switched = switchText(item.kind === 'message' ? item.modelSwitch : item.resolved?.modelSwitch);
	const profile: Href = { pathname: '/u/[id]', params: { id: item.actor } };

	const actions: HeldAction[] = [];
	if (item.text) actions.push({ title: 'Copy', icon: 'doc.on.doc', run: () => copy(item.text) }, { title: 'Select text', icon: 'selection.pin.in.out', run: () => setSelecting(true) });
	if (onDraft) actions.push({ title: 'Use as draft', icon: 'square.and.pencil', run: onDraft });
	if (onSend && canSend && !sending) actions.push({ title: 'Send', icon: 'paperplane', run: onSend });
	if (person && !mine) actions.push({ title: `Open ${who}’s page`, icon: 'person.crop.circle', run: () => router.push(profile) });
	return (
		<Column gap={6} style={mine ? styles.mine : styles.theirs}>
			{!mine && (
				<Tap href={person ? profile : undefined} accessibilityRole={person ? 'link' : 'text'} label={[who, proposal && 'suggests a prompt', teamOnly && 'hidden from agent'].filter(Boolean).join(', ')} disabled={!person} hitSlop={8} style={styles.name}>
					<Row>
						<Avatar name={who} size={24} />
						<Text kind="sub" weight="600" numberOfLines={1} shrink>
							{who}
						</Text>
						{teamOnly && <Hidden />}
						<Text kind="foot" tone="muted" numberOfLines={1}>
							{proposal && 'suggests a prompt · '}
							{clock(item.time)}
						</Text>
					</Row>
				</Tap>
			)}
			{(!!item.text || proposal) && (
				<Held actions={actions} style={[styles.bubble, mine ? styles.myBubble : styles.theirBubble, proposal && styles.proposal, teamOnly && styles.teamOnly]}>
					<Text tone={item.text ? 'default' : 'muted'}>{item.text ? <MentionText text={item.text} /> : `The ${item.review.length ? 'comments' : 'files'} below`}</Text>
				</Held>
			)}
			{selecting && <SelectText text={item.text} onClose={() => setSelecting(false)} />}
			{item.attachments.length > 0 && <SentFiles files={item.attachments} end={mine} />}
			<ReviewComments review={item.review} threadId={threadId} />
			{(onDraft || onSend) && (
				<Row wrap gap={space.m}>
					{onDraft && <Button title="Use as draft" icon="square.and.pencil" small onPress={onDraft} accessibilityHint="Put it in your message box to edit and send as yours" />}
					{onSend && <Button title="Send" icon="paperplane" look="filled" small busy={sending} disabled={!canSend} onPress={onSend} accessibilityHint="Send it to the agent as it is, as your own message" />}
				</Row>
			)}
			{(mine || !!under || !!switched) && (
				<Row>
					{mine && teamOnly && <Hidden />}
					<Text
						kind="foot"
						tone="muted"
						shrink
						style={mine && styles.end}
						accessibilityLabel={switched ? [mine && clock(item.time), under, `Agent settings changed: ${switched}`].filter(Boolean).join(', ') : undefined}
					>
						{[mine && clock(item.time), under, switched].filter(Boolean).join(' · ')}
					</Text>
				</Row>
			)}
		</Column>
	);
}

/** On what people say to each other: the agent never sees it. */
const Hidden = () => (
	<Row gap={space.xs}>
		<Icon name="eye.slash" size={12} tone="info" />
		<Text kind="foot" tone="info" numberOfLines={1}>
			Hidden from agent
		</Text>
	</Row>
);

function copy(text: string) {
	Clipboard.setStringAsync(text);
	haptic.done();
}

const styles = sheet(() => ({
	mine: { alignItems: 'flex-end' },
	theirs: { alignItems: 'flex-start' },
	name: { maxWidth: '100%' },
	bubble: { maxWidth: '88%', minHeight: touch, justifyContent: 'center', paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: radius.l, borderCurve: 'continuous' },
	myBubble: { backgroundColor: color.muted },
	theirBubble: { backgroundColor: color.card, borderWidth: hairline, borderColor: color.border },
	// It hasn't gone to the agent yet, so for everyone it reads as a draft.
	proposal: { backgroundColor: undefined, borderWidth: 1, borderStyle: 'dashed', borderColor: color.mutedFg },
	teamOnly: { backgroundColor: color.infoSoft, borderWidth: 1, borderColor: color.infoSoft },
	end: { textAlign: 'right' }
}));
