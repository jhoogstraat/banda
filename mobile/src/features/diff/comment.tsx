import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { where, type Comment } from '@web/diff.ts';
import { composeOf, useDraft } from '@/state/compose';
import { useStore } from '@/state/store';
import { color, Field, gutter, radius, space, Text } from '@/ui';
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
				<Stack.Toolbar placement="left">
					<Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.back()} />
				</Stack.Toolbar>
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
		<ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
			{/* What was typed isn't lost to a swipe. */}
			<Stack.Screen options={{ title: index === undefined ? 'Comment' : 'Edit the comment', gestureEnabled: body.trim() === comment.body }} />
			<Stack.Toolbar placement="left">
				<Stack.Toolbar.Button onPress={close}>Cancel</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button variant="done" disabled={!body.trim()} onPress={save}>
					{index === undefined ? 'Add to review' : 'Save'}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<Text kind="foot" tone="muted" numberOfLines={2} ellipsizeMode="head">
				{where(comment)}
			</Text>
			<Excerpt lines={lines} />
			<Field multiline autoFocus value={body} onChangeText={setBody} placeholder={`Comment on ${lines.length === 1 ? 'this line' : `${lines.length} lines`}`} accessibilityLabel="Comment" style={styles.field} />
			{index === undefined && lines.length === 1 && (
				<Text kind="foot" tone="muted">
					For several lines, hold the first one and drag.
				</Text>
			)}
		</ScrollView>
	);
}

const SHOWN = 6;

/** The commented lines, colored as in the diff; the last ones of many. */
export function Excerpt({ lines }: { lines: string[] }) {
	return (
		<View style={styles.code}>
			{lines.length > SHOWN && (
				<Text kind="foot" tone="muted" style={styles.line}>
					{lines.length - SHOWN} more line{lines.length - SHOWN > 1 ? 's' : ''} above
				</Text>
			)}
			{lines.slice(-SHOWN).map((l, i) => (
				<Text
					key={i}
					kind="code"
					numberOfLines={1}
					maxFontSizeMultiplier={1.6}
					style={[styles.line, l[0] === '+' && { backgroundColor: color.diffAdd, color: color.diffAddFg }, l[0] === '-' && { backgroundColor: color.diffDel, color: color.diffDelFg }]}
				>
					{l.replace(/\t/g, '  ')}
				</Text>
			))}
		</View>
	);
}

const styles = StyleSheet.create({
	page: { padding: gutter, gap: space.m },
	field: { backgroundColor: color.card },
	code: { borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: color.card, paddingVertical: space.xs },
	line: { paddingHorizontal: space.m }
});
