import { useState } from 'react';
import { Platform } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { where, type Comment } from '@web/diff.ts';
import { composeOf, useDraft } from '@/state/compose';
import { useStore } from '@/state/store';
import { EditLines } from '@/features/cards';
import { Bar, barAction, Close, color, Field, gutter, sheet, space, Text } from '@/ui';
import { FormScroll } from './form-scroll';
import { ReviewSheet } from './review';

/**
 * A comment on lines of the diff: a new one (`at`, a Comment without its body, as JSON), or the pending review's
 * `index`th. With `review` it is the whole pending review, to send.
 */
export function CommentSheet() {
	const { id, at, index, review } = useLocalSearchParams<{ id: string; at?: string; index?: string; review?: string }>();
	if (review)
		return (
			<>
				<Close />
				<ReviewSheet id={id} />
			</>
		);
	return <Edit id={id} at={at} index={index === undefined ? undefined : Number(index)} />;
}

/** The lines a link says to comment on. */
function linesOf(at = ''): Comment | undefined {
	try {
		const { path, code, startLine, endLine, old } = JSON.parse(at);
		return typeof path === 'string' && typeof code === 'string' ? { path, code, startLine: Number(startLine), endLine: Number(endLine), old: !!old, body: '' } : undefined;
	} catch {
		return undefined;
	}
}

const SHOWN = 6;

function Edit({ id, at, index }: { id: string; at?: string; index?: number }) {
	const compose = composeOf(id);
	const pending = useStore(compose, (c) => c.review);
	const [comment] = useState(() => (index === undefined ? linesOf(at) : pending[index]));
	const [body, setBody, done] = useDraft(`${id}.${comment && where(comment)}.${index ?? ''}`, comment?.body);
	if (!comment) return <Text center tone="muted" style={styles.page}>{index === undefined ? 'The link doesn’t say which lines to comment on.' : 'This comment is no longer in the review.'}</Text>;
	const lines = comment.code.split('\n');
	const close = () => {
		done();
		router.back();
	};
	const save = () => {
		const next = { ...comment, body: body.trim() };
		compose.set({ review: index === undefined ? [...pending, next] : pending.map((c, i) => (i === index ? next : c)) });
		close();
	};
	return (
		<FormScroll style={styles.page}>
			{/* What was typed isn't lost to a swipe. */}
			<Stack.Screen options={{ title: index === undefined ? 'Comment' : 'Edit the comment', gestureEnabled: body.trim() === comment.body }} />
			{/* Android's cross is its back: what was typed waits. */}
			{Platform.OS === 'ios' ? (
				<Bar placement="left">
					{barAction({ title: 'Cancel', look: 'plain', run: close })}
				</Bar>
			) : (
				<Close />
			)}
			<Bar placement="right">
				{barAction({ title: index === undefined ? 'Add to review' : 'Save', disabled: !body.trim(), run: save })}
			</Bar>
			<Text kind="foot" tone="muted" numberOfLines={2} ellipsizeMode="head">
				{where(comment)}
			</Text>
			{/* The last ones: the field and the keyboard need the room. */}
			<EditLines lines={lines.length > SHOWN ? ['@@', ...lines.slice(-SHOWN)] : lines} />
			<Field multiline autoFocus value={body} onChangeText={setBody} placeholder={`Comment on ${lines.length === 1 ? 'this line' : `${lines.length} lines`}`} accessibilityLabel="Comment" style={styles.field} />
			{index === undefined && lines.length === 1 && (
				<Text kind="foot" tone="muted">
					For several lines, hold the first one and drag.
				</Text>
			)}
		</FormScroll>
	);
}

const styles = sheet(() => ({
	page: { padding: gutter, gap: space.m },
	field: { backgroundColor: color.card }
}));
