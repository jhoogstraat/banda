import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { since } from '@web/format.ts';
import type { PullRequest, PullRequestSummary } from '@web/gen/banda/v1/banda_pb.js';
import { pullLabels } from '@web/pullrequests.ts';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { gutter, Icon, Markdown, Note, pullColors, pullIcons, ListRow, space, Text } from '@/ui';
import { ForgeAction } from './forge-action';

/** What it is: its state, title, branches and description, and a way to its changes. */
export function Summary({ pr, s, threadId, owner }: { pr: PullRequest; s: PullRequestSummary; threadId: string; owner: boolean }) {
	useStore(inbox, (i) => i.now); // ages move on
	const files = pr.changedFiles ? `${pr.changedFiles} file${pr.changedFiles === 1 ? '' : 's'}` : 'Changes';
	return (
		<>
			<View style={styles.head}>
				<View style={styles.state} accessible accessibilityLabel={pullLabels[s.state]}>
					<Icon name={pullIcons[s.state]} size={15} color={pullColors[s.state]} />
					<Text kind="sub" weight="600" style={{ color: pullColors[s.state] }}>
						{pullLabels[s.state]}
					</Text>
				</View>
				<Text kind="title" selectable accessibilityRole="header">
					{s.title}
				</Text>
				<Text kind="sub" tone="muted">
					{pr.author} · <Text kind="code" tone="muted">{pr.headBranch}</Text> → <Text kind="code" tone="muted">{pr.baseBranch}</Text>
				</Text>
				{pr.error ? (
					<View style={styles.stale}>
						<Note icon="exclamationmark.triangle" tone="warning" text={`As of ${since(pr.fetchedAt)}: ${pr.error}`} />
						{owner && <ForgeAction message={pr.error} />}
					</View>
				) : (
					<Text kind="foot" tone="muted">
						Updated {since(pr.fetchedAt)}
					</Text>
				)}
			</View>
			<ListRow
				icon="plus.forwardslash.minus"
				title={files}
				trailing={
					<View style={styles.counts}>
						<Text kind="sub" tone="success">+{pr.additions}</Text>
						<Text kind="sub" tone="destructive">−{pr.deletions}</Text>
					</View>
				}
				chevron
				accessibilityLabel={`View diff: ${files}, ${pr.additions} added, ${pr.deletions} removed`}
				onPress={() => router.push({ pathname: '/t/[id]/diff', params: { id: threadId } })}
			/>
			<View style={styles.body}>
				{pr.body ? (
					<Markdown text={pr.body} />
				) : (
					<Text kind="sub" tone="muted">
						No description.
					</Text>
				)}
			</View>
		</>
	);
}

const styles = StyleSheet.create({
	head: { paddingHorizontal: gutter, paddingTop: space.m, paddingBottom: space.s, gap: space.s },
	state: { flexDirection: 'row', alignItems: 'center', gap: 6 },
	stale: { gap: space.s },
	counts: { flexDirection: 'row', gap: space.s },
	body: { paddingHorizontal: gutter, paddingVertical: space.s }
});
