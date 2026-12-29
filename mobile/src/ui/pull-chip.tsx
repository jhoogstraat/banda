import { StyleSheet, View } from 'react-native';
import { ChecksState, Mergeable, PullState, ReviewState, type PullRequestSummary } from '@web/gen/banda/v1/banda_pb.js';
import { describe, live, ref } from '@web/pullrequests.ts';
import { Icon, type SFSymbol } from './icon';
import { Text } from './text';
import { pullColors, type Tone } from './theme';

/** How a pull request's state looks: the forges' colors. */
export const pullIcons: Record<PullState, SFSymbol> = {
	[PullState.UNSPECIFIED]: 'arrow.triangle.pull',
	[PullState.OPEN]: 'arrow.triangle.pull',
	[PullState.DRAFT]: 'arrow.triangle.pull',
	[PullState.MERGED]: 'arrow.triangle.merge',
	[PullState.CLOSED]: 'xmark.circle'
};
export const checkLooks: Record<ChecksState, { icon: SFSymbol; tone: Tone }> = {
	[ChecksState.UNSPECIFIED]: { icon: 'circle.dashed', tone: 'muted' },
	[ChecksState.PENDING]: { icon: 'circle.dotted.circle', tone: 'warning' },
	[ChecksState.PASSING]: { icon: 'checkmark.circle', tone: 'success' },
	[ChecksState.FAILING]: { icon: 'xmark.circle', tone: 'destructive' },
	[ChecksState.SKIPPED]: { icon: 'circle.dashed', tone: 'muted' }
};

/** A pull request at a glance: its state, number, and only the checks, review and conflicts that say something. */
export function PullChip({ pr }: { pr: PullRequestSummary }) {
	const open = live(pr);
	const checks = open && pr.checks !== ChecksState.UNSPECIFIED ? checkLooks[pr.checks] : undefined;
	return (
		<View style={styles.chip} accessible accessibilityLabel={describe(pr)}>
			<Icon name={pullIcons[pr.state]} size={12} color={pullColors[pr.state]} />
			<Text kind="foot" tone="muted" style={styles.number}>
				{ref(pr)}
			</Text>
			{checks && <Icon name={checks.icon} size={12} tone={checks.tone} />}
			{open && pr.review === ReviewState.APPROVED && <Icon name="person.crop.circle.badge.checkmark" size={13} tone="success" />}
			{open && pr.review === ReviewState.CHANGES_REQUESTED && <Icon name="person.crop.circle.badge.xmark" size={13} tone="destructive" />}
			{open && pr.mergeable === Mergeable.CONFLICTS && <Icon name="exclamationmark.triangle" size={12} tone="destructive" />}
		</View>
	);
}

const styles = StyleSheet.create({
	chip: { flexDirection: 'row', alignItems: 'center', gap: 3 },
	number: { fontVariant: ['tabular-nums'] }
});
