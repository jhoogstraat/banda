import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { answerOf, draftOf, freeVotes, permissionOutcome, pick, questionsOf, typeOther, voters, type Draft, type Question } from '@web/chat-text.ts';
import type { Item } from '@web/events.ts';
import { PermissionDecision, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { mayAnswer } from '@web/permissions.ts';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { Button, Card, Chip, color, Column, ErrorText, Field, haptic, Icon, radius, space, Tap, Text, touch, useCall } from '@/ui';
import { Answer, Ask, Settled } from './answer';

/**
 * The agent's clarifying questions (AskUserQuestion). Everyone may vote; the owner's answer, or a trusted teammate's,
 * is what the agent gets.
 */
export function QuestionCard({ item, thread }: { item: Extract<Item, { kind: 'permission' }>; thread: Thread }) {
	const { me, name } = usePeople();
	const { busy, error, run } = useCall();
	const questions = questionsOf(item.req.inputJson);
	const mine = item.votes[me?.id ?? ''];
	const [drafts, setDrafts] = useState(() => questions.map((q) => draftOf(q, mine)));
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

	const ids = { threadId: thread.id, requestId: item.req.id };
	const can = mayAnswer(thread, me?.id);
	const answers = Object.fromEntries(questions.map((q, i) => [q.question, answerOf(q, drafts[i].picks, drafts[i].other)]));
	const complete = questions.length > 0 && Object.values(answers).every(Boolean);

	return (
		<Card waiting={can} role="group" aria-label="Question">
			<Ask icon="questionmark.bubble">The agent asks {questions.length > 1 ? `${questions.length} questions` : 'a question'}</Ask>
			{questions.map((q, i) => (
				<Ballot key={q.question} question={q} votes={item.votes} draft={drafts[i]} disabled={busy} onChange={(d) => setDrafts(drafts.map((was, j) => (j === i ? d : was)))} />
			))}
			{can ? (
				<Answer
					busy={busy}
					error={error}
					no="Decline"
					hint="Why not (optional)"
					onNo={(message) => run(() => api.permissionAnswer({ ...ids, decision: PermissionDecision.DENY, message }), { stay: true })}
				>
					<Button title="Send answers" icon="checkmark" look="attention" wide busy={busy} disabled={!complete} onPress={() => run(() => api.permissionAnswer({ ...ids, decision: PermissionDecision.ALLOW, answers }), { stay: true })} />
				</Answer>
			) : (
				<Column>
					<Button title={mine ? 'Change vote' : 'Vote'} wide busy={busy} disabled={!complete} onPress={() => run(() => api.permissionVote({ ...ids, answers }))} />
					<Text kind="sub" tone="muted">
						{mine ? 'Your vote is in.' : 'Your vote shows here;'} {name(thread.ownerId)} sends the answer.
					</Text>
					<ErrorText text={error} />
				</Column>
			)}
		</Card>
	);
}

type BallotProps = { question: Question; votes: Extract<Item, { kind: 'permission' }>['votes']; draft: Draft; disabled: boolean; onChange: (d: Draft) => void };

/** One question: its options with who voted for them, and room for another answer. */
function Ballot({ question: q, votes, draft, disabled, onChange }: BallotProps) {
	const { name } = usePeople();
	return (
		<Column>
			{!!q.header && <Chip label={q.header} tone="muted" />}
			<Text kind="heading">{q.question}</Text>
			{q.options.map(({ label, description }) => {
				const on = draft.picks.includes(label);
				const who = voters(votes, q, label).map(name).join(', ');
				return (
					<Tap
						key={label}
						fills
						accessibilityRole={q.multiSelect ? 'checkbox' : 'radio'}
						accessibilityState={{ checked: on, disabled }}
						label={[label, description, who && `Votes: ${who}`].filter(Boolean).join(', ')}
						disabled={disabled}
						onPress={() => (haptic.pick(), onChange(pick(q, draft, label)))}
						style={[styles.option, on && styles.on]}
					>
						<Icon name={q.multiSelect ? (on ? 'checkmark.square.fill' : 'square') : on ? 'largecircle.fill.circle' : 'circle'} size={18} tone={on ? 'default' : 'muted'} style={styles.mark} />
						<Column gap={2} fill>
							<Text kind="callout">{label}</Text>
							{!!description && (
								<Text kind="foot" tone="muted">
									{description}
								</Text>
							)}
							{!!who && (
								<Text kind="foot" weight="600">
									{who}
								</Text>
							)}
						</Column>
					</Tap>
				);
			})}
			<Field value={draft.other} onChangeText={(text) => onChange(typeOther(q, draft, text))} editable={!disabled} placeholder="Other…" accessibilityLabel={`Other answer: ${q.header || q.question}`} />
			{freeVotes(votes, q).map((v) => (
				<Text key={v.user} kind="sub" tone="muted">
					{name(v.user)}: {v.answer}
				</Text>
			))}
		</Column>
	);
}

const styles = StyleSheet.create({
	option: { flexDirection: 'row', gap: space.m, minHeight: touch, paddingHorizontal: space.m, paddingVertical: 10, borderRadius: radius.m, borderCurve: 'continuous', borderWidth: 1, borderColor: color.border },
	on: { borderColor: color.fg, backgroundColor: color.muted },
	mark: { paddingTop: 1 }
});
