import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { where, type Comment } from '@web/diff.ts';
import { color, hairline, IconButton, radius, Row, space, Tap, Text, touch, type TapProps } from '@/ui';
import { EditLines } from './lines';
import { MentionText } from './mention-text';

type Props = Pick<TapProps, 'href' | 'hint'> & {
	comment: Comment;
	/** Its lines show from the start. */
	open?: boolean;
	onRemove?: () => void;
	/** Instead of what it says: a field to write it in. */
	children?: ReactNode;
};

/** A comment on lines of the diff: which, how they read, and what it says of them. */
export function ReviewComment({ comment: c, open: start = false, onRemove, children, ...link }: Props) {
	const [open, setOpen] = useState(start);
	const lines = (
		<Text kind="code" numberOfLines={1} ellipsizeMode="head">
			{where(c)}
		</Text>
	);
	return (
		<View style={styles.card}>
			<Row gap={0} style={styles.head}>
				{link.href ? <Tap {...link} style={styles.where}>{lines}</Tap> : <View style={styles.where}>{lines}</View>}
				{!!c.code && <IconButton icon={open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" label="Toggle the code" onPress={() => setOpen(!open)} />}
				{onRemove && <IconButton icon="xmark" size={12} tone="muted" label={`Remove the comment on ${where(c)}`} onPress={onRemove} />}
			</Row>
			{open && <EditLines lines={c.code.split('\n')} />}
			{children ??
				(!!c.body && (
					<Text kind="callout" style={styles.body}>
						<MentionText text={c.body} />
					</Text>
				))}
		</View>
	);
}

/** The comments that were posted with a message. */
export const ReviewComments = ({ review, threadId }: { review: Comment[]; threadId: string }) =>
	review.map((c, i) => (
		<ReviewComment key={i} comment={c} open hint="Shows it in the diff" href={{ pathname: '/t/[id]/diff', params: { id: threadId, file: c.path, line: String(c.startLine), ...(c.old && { old: '1' }) } }} />
	));

const styles = StyleSheet.create({
	card: { alignSelf: 'stretch', borderWidth: hairline, borderColor: color.border, borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.card, overflow: 'hidden' },
	head: { paddingRight: space.xs },
	where: { flex: 1, minHeight: touch, justifyContent: 'center', paddingHorizontal: space.m },
	body: { padding: space.m }
});
