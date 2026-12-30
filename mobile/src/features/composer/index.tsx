import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Keyboard, Platform, TextInput, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { KeyboardController, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { attachFrom, removeFile, retryUpload } from '@/state/attach';
import { composeOf, onWrite, take } from '@/state/compose';
import { usePeople } from '@/state/inbox';
import { useStore } from '@/state/store';
import { isOwner, type OpenThread } from '@/state/thread';
import { AttachMenu, Attachments, caret as cursor, Chip, color, ErrorText, Glass, gutter, hairline, haptic, Icon, IconButton, Row, sheet, space, Text, touch, type } from '@/ui';
import { complete, message, outcome, placeholder, putBack, reviewText, suggest, teamOnly, type Suggestion } from '@web/compose.ts';
import { Mode, Status } from '@web/gen/banda/v1/banda_pb.js';
import { shortModel } from '@web/options.ts';
import { Review } from './review';
import { Suggestions } from './suggestions';
import { Typing } from './typing';

/** A second tap on Send must not land on the Stop that takes its place. */
const calm = 600;

/**
 * The composer over the bottom of a thread's chat. It places itself: absolute at the bottom, above the home indicator,
 * following the keyboard. `onHeight` says how much of the chat it covers without the keyboard.
 */
export function Composer({ open, onHeight, children }: { open: OpenThread; onHeight: (height: number) => void; /** Sits on top of it. */ children?: ReactNode }) {
	const insets = useSafeAreaInsets();
	const { height, fontScale } = useWindowDimensions();
	const { me, users, name } = usePeople();
	const box = composeOf(open.id);
	const { text, files, review } = useStore(box, (s) => s);
	const { thread, commands, error } = useStore(open.state, (s) => ({ thread: s.thread, commands: s.commands, error: s.error || (s.thread ? s.loadError : '') }));
	const input = useRef<ComponentRef<typeof TextInput>>(null);
	useEffect(() => onWrite(open.id, () => input.current?.focus()), [open.id]);
	useEffect(() => {
		// Android's back closes the keyboard and leaves the field its focus: the composer would stay unfolded.
		const hidden = Platform.OS === 'android' ? Keyboard.addListener('keyboardDidHide', () => input.current?.blur()) : undefined;
		return () => hidden?.remove();
	}, []);
	const typedAt = useRef(0);
	const going = useRef(false); // two taps can come before the next render
	const [focused, setFocused] = useState(false);
	const [caret, setCaret] = useState(text.length);
	const [sending, setSending] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [asks, setAsks] = useState<boolean>();

	const owner = isOwner(thread);
	const chat = thread?.mode === Mode.CHAT;
	const ask = asks ?? owner; // the owner's review goes to the agent unless they say otherwise
	const people = users.filter((u) => u.id !== me?.id);
	const empty = !text.trim() && !files.length && !review.length;
	const ready = !!thread && thread.status !== Status.STARTING && !empty && files.every((f) => f.sent);
	const stop = empty && !sending && owner && thread?.status === Status.WORKING;
	const suggestions = focused ? suggest(text.slice(0, caret), owner ? commands : [], people) : [];
	const post = message(review.length ? reviewText(text, ask) : text, review, users, me?.id);
	const writing = { text: post.text, owner, chat, person: post.mentionedUserIds.length > 0, review: review.length > 0, files: files.length > 0, theirs: name(thread?.ownerId ?? '') };
	const does = thread ? outcome(thread, writing) : '';
	const hidden = teamOnly(writing);
	// One line until it is used: then the text gets the whole width, and the controls their own line under it.
	const large = fontScale > 1.4;
	// Chat mode shows before anyone writes: its chip, and room for the placeholder that says what the agent sees.
	const tall = focused || !empty || !owner || chat || large;
	const row = large ? 56 : touch; // the tools: a chip's word at its largest is 48 high

	function typed(next: string) {
		box.set({ text: next });
		if (Date.now() - typedAt.current < 2500) return;
		typedAt.current = Date.now();
		api.sendTyping({ threadId: open.id }).catch(() => {});
	}

	function choose(s: Suggestion) {
		haptic.pick();
		const done = complete(text, caret, s);
		box.set({ text: done.text });
		setCaret(done.caret);
	}

	async function send() {
		if (!ready || going.current) return;
		going.current = true;
		const { message: sent, sent: done } = take(open.id);
		KeyboardController.dismiss();
		setSending(true);
		typedAt.current = 0;
		const calmed = new Promise((r) => setTimeout(r, calm));
		const post = message(sent.review.length ? reviewText(sent.text, ask) : sent.text, sent.review, users, me?.id);
		if (await open.act(() => api.sendMessage({ threadId: open.id, message: { ...post, attachments: sent.files.map((f) => f.sent!) } }))) {
			done();
			setAsks(undefined); // chosen for this review, not for the next
			haptic.done();
		} else {
			box.set(putBack(box.get(), sent));
			haptic.failed();
		}
		await calmed;
		going.current = false;
		setSending(false);
	}

	async function interrupt() {
		haptic.tap();
		setStopping(true);
		await open.interrupt();
		setStopping(false);
	}

	return (
		<KeyboardStickyView style={styles.dock} pointerEvents="box-none" offset={{ closed: 0, opened: Math.max(insets.bottom, space.m) - space.s }}>
			<Suggestions list={suggestions} onPick={choose} />
			<View style={[styles.margin, { paddingBottom: Math.max(insets.bottom, space.m) }]} pointerEvents="box-none" onLayout={(e) => onHeight(e.nativeEvent.layout.height)}>
				{children}
				<Typing open={open} />
				<Glass style={styles.pill}>
					{!!error && (
						<Row gap={0} style={styles.error}>
							<ErrorText text={error} style={styles.fill} />
							<IconButton icon="xmark" label="Dismiss" size={12} tone="muted" onPress={() => open.state.set({ error: '', loadError: '' })} />
						</Row>
					)}
					<Review list={review} ask={ask} onAsk={setAsks} onChange={(review) => box.set({ review })} />
					<Attachments files={files} onRemove={(key) => removeFile(box, key)} onRetry={(f) => retryUpload(box, f)} />
					{!!does && (
						<Row gap={6} style={[styles.does, hidden && styles.hidden]}>
							<Icon name={hidden ? 'eye.slash' : 'sparkles'} size={12} tone={hidden ? 'info' : 'muted'} />
							<Text kind="foot" tone={hidden ? 'info' : 'muted'} fill accessibilityLiveRegion="polite">
								{does}
							</Text>
						</Row>
					)}
					<View>
						<TextInput
							ref={input}
							multiline
							value={text}
							onChangeText={typed}
							onSelectionChange={(e) => setCaret(e.nativeEvent.selection.end)}
							onFocus={() => setFocused(true)}
							onBlur={() => setFocused(false)}
							placeholder={placeholder(thread, owner, name)}
							placeholderTextColor={color.mutedFg}
							{...cursor}
							accessibilityLabel="Message"
							maxFontSizeMultiplier={2}
							style={[styles.input, { maxHeight: height * 0.28 }, tall ? [styles.above, { marginBottom: row }] : styles.beside]}
						/>
						<Row style={[styles.tools, { height: row }]} pointerEvents="box-none">
							<AttachMenu onPick={async (source) => open.state.set({ error: await attachFrom(box, source) })} />
							{tall && thread && (
								<Chip
									label={chat ? 'Chat' : 'Agent'}
									icon={chat ? 'bubble.left.and.bubble.right' : 'sparkles'}
									tone={chat ? 'info' : 'default'}
									onPress={owner ? () => (haptic.pick(), open.toggleMode()) : undefined}
									accessibilityLabel={`${chat ? 'Chat mode, hidden from agent' : 'Agent mode'}${owner ? `: switch to ${chat ? 'agent' : 'chat'} mode` : ''}`}
									style={styles.chip}
								/>
							)}
							<View style={styles.fill} pointerEvents="none" />
							{thread && (
								<Chip
									label={tall && !large ? shortModel(thread.model) : ''}
									icon="cpu"
									trailing="chevron.down"
									onPress={() => router.push(`/t/${open.id}/run`)}
									accessibilityLabel={`Run settings: ${thread.model}, ${thread.effort}`}
									style={styles.chip}
								/>
							)}
							{stop ? (
								<IconButton icon="stop.fill" label="Stop" look="filled" size={14} busy={stopping} onPress={interrupt} style={styles.send} />
							) : (
								<IconButton icon="arrow.up" label="Send" look="filled" size={17} busy={sending} disabled={!ready} onPress={send} style={styles.send} />
							)}
						</Row>
					</View>
				</Glass>
			</View>
		</KeyboardStickyView>
	);
}

const styles = sheet(() => ({
	dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
	margin: { paddingHorizontal: gutter, gap: space.s },
	pill: { overflow: 'hidden', ...(Platform.OS === 'ios' && { borderWidth: hairline, borderColor: color.border }) },
	error: { paddingLeft: space.l, paddingRight: space.xs, paddingTop: space.s },
	fill: { flex: 1 },
	chip: { flexShrink: 1, alignSelf: 'center' },
	does: { paddingHorizontal: space.l, paddingVertical: space.s },
	hidden: { backgroundColor: color.infoSoft },
	// The field stays the same view in both layouts, or it would lose the keyboard: only its margins change.
	input: { ...type.body, lineHeight: undefined, color: color.fg, minHeight: 52, paddingTop: 15, paddingBottom: 15 },
	beside: { marginLeft: touch + space.xs, marginRight: 116 },
	above: { marginHorizontal: space.l, paddingBottom: space.s },
	tools: { position: 'absolute', left: space.xs, right: space.s, bottom: space.xs },
	send: { marginLeft: space.xs }
}));
