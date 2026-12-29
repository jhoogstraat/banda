import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import { ChecksState, type PullRequest, type PullRequestCheck, type PullRequestSummary } from '@web/gen/banda/v1/banda_pb.js';
import { checkLabels, checksSummary, duration } from '@web/pullrequests.ts';
import { openHref } from '@/state/links';
import { checkLooks, color, gutter, Icon, ListRow, SectionTitle, Separator, Shelf, space, Text } from '@/ui';

const MANY = 6;
const loud = (c: PullRequestCheck) => c.state === ChecksState.FAILING || c.state === ChecksState.PENDING;

/** The checks: of many, those that passed are folded away. */
export function Checks({ pr, s }: { pr: PullRequest; s: PullRequestSummary }) {
	const [all, setAll] = useState(false);
	const look = checkLooks[s.checks];
	const folds = pr.checks.length > MANY;
	const quiet = pr.checks.filter((c) => !loud(c));
	return (
		<>
			<SectionTitle title="Checks" trailing={pr.checks.length ? <Icon name={look.icon} size={15} tone={look.tone} /> : undefined} />
			<Text kind="sub" tone={look.tone} style={styles.summary}>
				{checksSummary(pr.checks)}
			</Text>
			{(folds ? pr.checks.filter(loud) : pr.checks).map((c, i) => (
				<Check key={i} c={c} />
			))}
			{folds && !!quiet.length && <Shelf title="Passed or skipped" count={quiet.length} open={all} onToggle={() => setAll(!all)} />}
			{folds && all && quiet.map((c, i) => <Check key={i} c={c} />)}
		</>
	);
}

function Check({ c }: { c: PullRequestCheck }) {
	const { icon, tone } = checkLooks[c.state];
	const took = c.startedAt ? duration(timestampDate(c.startedAt), c.completedAt && timestampDate(c.completedAt)) : '';
	const said = [c.status.replaceAll('_', ' '), took].filter(Boolean).join(' · ');
	return (
		<>
			<ListRow
				leading={<Icon name={icon} size={17} tone={tone} style={styles.icon} />}
				title={<Text kind="sub">{c.name}</Text>}
				subtitle={said}
				trailing={c.url ? <Icon name="arrow.up.right" size={12} color={color.faint} /> : undefined}
				accessibilityLabel={`${c.name}: ${checkLabels[c.state]}, ${said}`}
				onPress={c.url ? () => openHref(c.url) : undefined}
			/>
			<Separator inset={gutter + 38} />
		</>
	);
}

const styles = StyleSheet.create({
	summary: { paddingHorizontal: gutter, paddingBottom: space.xs },
	icon: { width: 26, alignItems: 'center' }
});
