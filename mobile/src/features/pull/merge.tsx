import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { since } from '@web/format.ts';
import { Mergeable, PullState, type PullRequest, type PullRequestSummary, type Thread } from '@web/gen/banda/v1/banda_pb.js';
import { live, mergeText, methodLabels, noun, ref } from '@web/pullrequests.ts';
import { api } from '@/api/client';
import { usePeople } from '@/state/inbox';
import { Button, Card, ChoiceMenu, confirm, gutter, Note, Row, space, Text } from '@/ui';
import type { Pull } from './use-pull';

/** Whether it can go in, and the owner's way to do it. */
export function Merge({ pr, s, thread, owner, pull: { act, busy } }: { pr: PullRequest; s: PullRequestSummary; thread: Thread; owner: boolean; pull: Pull }) {
	const { name } = usePeople();
	const [picked, setPicked] = useState('');
	const threadId = thread.id;
	const method = pr.mergeMethods.includes(picked) ? picked : (pr.mergeMethods[0] ?? '');
	const label = (m: string) => methodLabels[m] ?? m;
	const conflicts = s.mergeable === Mergeable.CONFLICTS;

	if (s.state === PullState.MERGED)
		return (
			<Text kind="sub" tone="muted" style={styles.merged}>
				Merged{pr.mergedBy ? ` by ${pr.mergedBy}` : ''}
				{pr.mergedAt ? ` ${since(pr.mergedAt)}` : ''}.
			</Text>
		);
	if (!live(s)) return null;

	const merge = async () => {
		if (await confirm(`Merge ${noun(s.forge)} ${ref(s)}?`, `${label(method)}, into ${pr.baseBranch}.`, 'Merge')) act(api.pullRequestMerge({ threadId, method }));
	};
	return (
		<Card style={styles.card}>
			<Note
				icon={conflicts ? 'exclamationmark.triangle' : s.mergeable === Mergeable.CLEAN ? 'checkmark.circle' : s.mergeable === Mergeable.BLOCKED ? 'lock' : 'clock'}
				tone={conflicts ? 'destructive' : 'muted'}
				text={mergeText(pr)}
			/>
			{!owner ? (
				<Text kind="sub" tone="muted">
					{name(thread.ownerId)} merges it: it goes out with their token.
				</Text>
			) : s.state === PullState.DRAFT ? (
				<Button look="filled" title="Ready for review" busy={busy} onPress={() => act(api.pullRequestUpdate({ threadId, draft: false }))} />
			) : (
				<Row wrap>
					<Button look="filled" title="Merge" busy={busy} disabled={conflicts || !method} onPress={merge} style={styles.merge} />
					{pr.mergeMethods.length > 1 && (
						<ChoiceMenu label="Merge method" value={method} options={pr.mergeMethods.map((m) => [m, label(m)] as const)} onPick={setPicked} />
					)}
				</Row>
			)}
		</Card>
	);
}

const styles = StyleSheet.create({
	card: { marginHorizontal: gutter, marginTop: space.s },
	merge: { flexGrow: 1 },
	merged: { paddingHorizontal: gutter, paddingTop: space.s }
});
