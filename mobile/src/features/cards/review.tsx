import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { where, type Comment } from '@web/diff.ts';
import { color, hairline, Icon, radius, space, Text, touch } from '@/ui';
import { EditLines } from './lines';
import { MentionText } from './mention-text';

/** Comments on lines of the diff that were posted with a message. */
export const ReviewComments = ({ review, threadId }: { review: Comment[]; threadId: string }) => review.map((c, i) => <ReviewComment key={i} comment={c} threadId={threadId} />);

function ReviewComment({ comment: c, threadId }: { comment: Comment; threadId: string }) {
	const [open, setOpen] = useState(true);
	return (
		<View style={styles.card}>
			<View style={styles.head}>
				<Pressable accessibilityRole="button" accessibilityLabel="Toggle the code" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.toggle}>
					<Icon name={open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" />
				</Pressable>
				<Pressable
					accessibilityRole="link"
					accessibilityHint="Shows it in the diff"
					onPress={() => router.push({ pathname: '/t/[id]/diff', params: { id: threadId, file: c.path, line: String(c.startLine), ...(c.old && { old: '1' }) } })}
					style={({ pressed }) => [styles.where, pressed && { opacity: 0.6 }]}
				>
					<Text kind="code" numberOfLines={1} ellipsizeMode="head">
						{where(c)}
					</Text>
				</Pressable>
			</View>
			{open && !!c.code && <EditLines lines={c.code.split('\n')} />}
			{!!c.body && (
				<Text kind="callout" style={styles.body}>
					<MentionText text={c.body} />
				</Text>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	card: { alignSelf: 'stretch', borderWidth: hairline, borderColor: color.border, borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden' },
	head: { flexDirection: 'row', alignItems: 'center' },
	toggle: { width: 36, height: touch, alignItems: 'center', justifyContent: 'center' },
	where: { flex: 1, minHeight: touch, justifyContent: 'center', paddingRight: space.m },
	body: { padding: space.m }
});
