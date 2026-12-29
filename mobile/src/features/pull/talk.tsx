import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { since } from '@web/format.ts';
import type { PullRequest, PullRequestComment, Thread } from '@web/gen/banda/v1/banda_pb.js';
import { conversation, lastLines, reviewLabels } from '@web/pullrequests.ts';
import { api } from '@/api/client';
import { openHref } from '@/state/links';
import { Button, ButtonRow, Chip, color, Field, gutter, hairline, IconButton, Markdown, radius, SectionTitle, space, Text } from '@/ui';
import { reviewTones } from './people';
import type { Pull } from './use-pull';

/** Comments and reviews in time, review comments threaded under the lines they are about. */
export function Talk({ pr, thread, pull }: { pr: PullRequest; thread: Thread; pull: Pull }) {
	const { act, busy, canComment } = pull;
	const threadId = thread.id;
	const [comment, setComment] = useState('');
	const [replying, setReplying] = useState('');
	const [reply, setReply] = useState('');
	const talk = conversation(pr.comments);

	const send = async () => {
		if (await act(api.pullRequestComment({ threadId, body: comment }))) setComment('');
	};
	const sendReply = async (replyTo: string) => {
		if (!(await act(api.pullRequestComment({ threadId, body: reply, replyTo })))) return;
		setReply('');
		setReplying('');
	};

	return (
		<>
			<SectionTitle title="Conversation" />
			{!talk.length && (
				<Text kind="sub" tone="muted" style={styles.pad}>
					No comments yet.
				</Text>
			)}
			{talk.map(({ c, replies }) => (
				<View key={c.id} style={styles.item}>
					<Comment c={c} threadId={threadId} />
					{replies.map((r) => (
						<View key={r.id} style={styles.nested}>
							<Comment c={r} threadId={threadId} nested />
						</View>
					))}
					{canComment && !!(c.path || c.threadId) && (
						<View style={styles.nested}>
							{replying === c.id ? (
								<>
									<Field multiline autoFocus value={reply} onChangeText={setReply} placeholder="Reply" accessibilityLabel={`Reply to ${c.author}`} />
									<ButtonRow>
										<Button small look="filled" title="Reply" busy={busy} disabled={!reply.trim()} onPress={() => sendReply(c.id)} />
										<Button small look="plain" title="Cancel" onPress={() => setReplying('')} />
									</ButtonRow>
								</>
							) : (
								<ButtonRow>
									<Button small title="Reply" onPress={() => (setReply(''), setReplying(c.id))} />
									{!!c.threadId && (
										<Button small title={c.resolved ? 'Unresolve' : 'Resolve'} disabled={busy} onPress={() => act(api.pullRequestResolve({ threadId, reviewThread: c.threadId, resolved: !c.resolved }))} />
									)}
								</ButtonRow>
							)}
						</View>
					)}
				</View>
			))}
			<View style={[styles.pad, styles.box]}>
				{canComment ? (
					<>
						<Field multiline value={comment} onChangeText={setComment} placeholder="Leave a comment" accessibilityLabel="Comment" />
						<Button look="filled" title="Comment" busy={busy} disabled={!comment.trim()} onPress={send} />
					</>
				) : (
					<Connect name={thread.forge === 'gitlab' ? 'GitLab' : 'GitHub'} />
				)}
			</View>
		</>
	);
}

const Connect = ({ name }: { name: string }) => (
	<>
		<Text kind="sub" tone="muted">
			Comments go out as you: connect {name}, or add a GIT_TOKEN secret, in Settings to comment here.
		</Text>
		<ButtonRow>
			<Button small title={`Connect ${name}`} onPress={() => router.push('/settings/accounts')} />
			<Button small title="Add GIT_TOKEN" onPress={() => router.push('/settings/secrets?name=GIT_TOKEN')} />
		</ButtonRow>
	</>
);

function Comment({ c, threadId, nested }: { c: PullRequestComment; threadId: string; nested?: boolean }) {
	const said = c.review ? reviewLabels[c.review].toLowerCase() : c.path && !nested ? 'commented' : '';
	return (
		<View style={styles.comment}>
			<View style={styles.head}>
				<Text kind="sub" style={styles.who}>
					<Text kind="sub" weight="600">{c.author}</Text>
					{!!said && <Text kind="sub" tone={reviewTones[c.review]}> {said}</Text>}
					<Text kind="sub" tone="muted"> · {since(c.createdAt)}</Text>
				</Text>
				{c.resolved && <Chip label="Resolved" tone="muted" style={styles.resolved} />}
				{!!c.url && <IconButton icon="arrow.up.right" label="Open on the forge" size={13} tone="muted" onPress={() => openHref(c.url)} style={styles.link} />}
			</View>
			{!!c.path && !nested && (
				<Pressable
					accessibilityRole="link"
					accessibilityLabel={`${c.path}${c.line ? `, line ${c.line}` : ''}`}
					accessibilityHint="Opens it in the changes"
					onPress={() => router.push({ pathname: '/t/[id]/diff', params: { id: threadId, file: c.path, ...(c.line ? { line: String(c.line) } : {}) } })}
					style={({ pressed }) => [styles.code, pressed && { backgroundColor: color.pressed }]}
				>
					<Text kind="caption" tone="muted" numberOfLines={1} ellipsizeMode="head" style={styles.path}>
						{c.path}
						{c.line ? `:${c.line}` : ''}
					</Text>
					{!!c.diffHunk && (
						<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hunk}>
							<Text kind="code">{lastLines(c.diffHunk)}</Text>
						</ScrollView>
					)}
				</Pressable>
			)}
			{!!c.body && <Markdown text={c.body} />}
		</View>
	);
}

const styles = StyleSheet.create({
	pad: { paddingHorizontal: gutter },
	item: { paddingHorizontal: gutter, paddingVertical: space.m, gap: space.m, borderTopWidth: hairline, borderColor: color.border },
	nested: { borderLeftWidth: 2, borderColor: color.border, paddingLeft: space.m, gap: space.s },
	comment: { gap: space.s },
	head: { flexDirection: 'row', alignItems: 'center', gap: space.s },
	who: { flex: 1 },
	resolved: { minHeight: 24, paddingVertical: 2, paddingHorizontal: space.s },
	link: { width: 28, height: 28 },
	code: { borderRadius: radius.s, borderCurve: 'continuous', borderWidth: hairline, borderColor: color.border, backgroundColor: color.card, overflow: 'hidden' },
	path: { paddingHorizontal: space.m, paddingVertical: space.s, borderBottomWidth: hairline, borderColor: color.border },
	hunk: { paddingHorizontal: space.m, paddingVertical: space.s },
	box: { gap: space.m, paddingTop: space.m }
});
