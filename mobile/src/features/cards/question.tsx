import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { answerOf, freeVotes, permissionOutcome, questionsOf, voters, type Question } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { PermissionDecision, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { Button, Card, Chip, color, ErrorText, Field, haptic, Icon, radius, space, Text, touch, useCall } from '@/ui';
import { Ask, Settled } from './answer';

/**
 * The agent's clarifying questions (AskUserQuestion). Everyone may vote; the owner's answer, or a trusted teammate's,
 * is what the agent gets.
 */
export function QuestionCard({ item, thread }: { item: Extract<Item, { kind: 'permission' }>; thread: Thread }) {
	const { me, name } = usePeople();
	const { busy, error, run } = useCall();
	const questions = questionsOf(item.req.inputJson);
	const mine = item.votes[me?.id ?? ''];
	// Starts from my earlier vote.
	const [picks, setPicks] = useState<Record<string, string[]>>(() =>
		mine ? Object.fromEntries(questions.map((q) => [q.question, q.options.map((o) => o.label).filter((label) => voters({ mine }, q, label).length)])) : {}
	);
	const [other, setOther] = useState<Record<string, string>>(() => (mine ? Object.fromEntries(questions.map((q) => [q.question, freeVotes({ mine }, q)[0]?.answer ?? ''])) : {}));
	const [reason, setReason] = useState('');
	const [noting, setNoting] = useState(false);

	const threadId = thread.id;
	const requestId = item.req.id;
	const can = thread.ownerId === me?.id || thread.trusted;
	const answers = Object.fromEntries(questions.map((q) => [q.question, answerOf(q, picks[q.question], other[q.question])]));
	const complete = questions.length > 0 && questions.every((q) => answers[q.question]);

	const { resolved } = item;
	if (resolved)
		return (
			<Settled good={resolved.decision === PermissionDecision.ALLOW} text={permissionOutcome('AskUserQuestion', resolved, name)}>
				{questions.map((q) => (
					<View key={q.question}>
						<Text kind="sub" tone="muted">
							{q.question}
						</Text>
						{!!resolved.answers[q.question] && <Text kind="callout">{resolved.answers[q.question]}</Text>}
					</View>
				))}
			</Settled>
		);

	function pick(q: Question, label: string) {
		haptic.pick();
		const was = picks[q.question] ?? [];
		setPicks({ ...picks, [q.question]: !q.multiSelect ? [label] : was.includes(label) ? was.filter((l) => l !== label) : [...was, label] });
		if (!q.multiSelect) setOther({ ...other, [q.question]: '' });
	}
	function type(q: Question, text: string) {
		setOther({ ...other, [q.question]: text });
		if (!q.multiSelect && text) setPicks({ ...picks, [q.question]: [] });
	}
	const answer = (decision: PermissionDecision) =>
		run(() => api.permissionAnswer({ threadId, requestId, decision, message: reason.trim(), answers: decision === PermissionDecision.ALLOW ? answers : {} }), { stay: true });

	return (
		<Card waiting={can} role="group" aria-label="Question">
			<Ask icon="questionmark.bubble">The agent asks {questions.length > 1 ? `${questions.length} questions` : 'a question'}</Ask>
			{questions.map((q) => (
				<View key={q.question} style={styles.question}>
					{!!q.header && <Chip label={q.header} tone="muted" />}
					<Text kind="heading">{q.question}</Text>
					{q.options.map((o) => (
						<Option
							key={o.label}
							label={o.label}
							description={o.description}
							several={!!q.multiSelect}
							on={!!picks[q.question]?.includes(o.label)}
							votes={voters(item.votes, q, o.label).map(name).join(', ')}
							disabled={busy}
							onPress={() => pick(q, o.label)}
						/>
					))}
					<Field value={other[q.question] ?? ''} onChangeText={(text) => type(q, text)} editable={!busy} placeholder="Other…" accessibilityLabel={`Other answer: ${q.header || q.question}`} />
					{freeVotes(item.votes, q).map((v) => (
						<Text key={v.user} kind="sub" tone="muted">
							{name(v.user)}: {v.answer}
						</Text>
					))}
				</View>
			))}
			{can ? (
				<View style={styles.actions}>
					<Button title="Send answers" icon="checkmark" look="attention" wide busy={busy} disabled={!complete} onPress={() => answer(PermissionDecision.ALLOW)} />
					{noting && <Field value={reason} onChangeText={setReason} autoFocus placeholder="Why not (optional)" accessibilityLabel="Reason" returnKeyType="send" onSubmitEditing={() => answer(PermissionDecision.DENY)} />}
					<View style={styles.row}>
						<Button title="Decline" icon="xmark" disabled={busy} onPress={() => answer(PermissionDecision.DENY)} style={styles.grow} />
						{!noting && <Button title="Add a note" disabled={busy} accessibilityLabel="Add a note to the decline" onPress={() => setNoting(true)} style={styles.grow} />}
					</View>
				</View>
			) : (
				<View style={styles.actions}>
					<Button title={mine ? 'Change vote' : 'Vote'} wide busy={busy} disabled={!complete} onPress={() => run(() => api.permissionVote({ threadId, requestId, answers }))} />
					<Text kind="sub" tone="muted">
						{mine ? 'Your vote is in.' : 'Your vote shows here;'} {name(thread.ownerId)} sends the answer.
					</Text>
				</View>
			)}
			<ErrorText text={error} />
		</Card>
	);
}

type OptionProps = { label: string; description?: string; several: boolean; on: boolean; votes: string; disabled: boolean; onPress: () => void };

const Option = ({ label, description, several, on, votes, disabled, onPress }: OptionProps) => (
	<Pressable
		accessibilityRole={several ? 'checkbox' : 'radio'}
		accessibilityState={{ checked: on, disabled }}
		accessibilityLabel={[label, description, votes && `Votes: ${votes}`].filter(Boolean).join(', ')}
		disabled={disabled}
		onPress={onPress}
		style={({ pressed }) => [styles.option, on && styles.on, pressed && { backgroundColor: color.pressed }]}
	>
		<Icon name={several ? (on ? 'checkmark.square.fill' : 'square') : on ? 'largecircle.fill.circle' : 'circle'} size={18} tone={on ? 'default' : 'muted'} style={styles.mark} />
		<View style={styles.words}>
			<Text kind="callout">{label}</Text>
			{!!description && (
				<Text kind="foot" tone="muted">
					{description}
				</Text>
			)}
			{!!votes && (
				<Text kind="foot" weight="600">
					{votes}
				</Text>
			)}
		</View>
	</Pressable>
);

const styles = StyleSheet.create({
	question: { gap: space.s },
	option: { flexDirection: 'row', gap: space.m, minHeight: touch, paddingHorizontal: space.m, paddingVertical: 10, borderRadius: radius.m, borderCurve: 'continuous', borderWidth: 1, borderColor: color.border },
	on: { borderColor: color.fg, backgroundColor: color.muted },
	mark: { paddingTop: 1 },
	words: { flex: 1, gap: 2 },
	actions: { gap: space.s },
	row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
	grow: { flexGrow: 1 }
});
