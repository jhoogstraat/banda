import { Alert, StyleSheet, View } from 'react-native';
import { ReviewState, type PullRequest } from '@web/gen/banda/v1/banda_pb.js';
import { logins, reviewLabels } from '@web/pullrequests.ts';
import { Chip, ChoiceMenu, gutter, SectionTitle, space, Text, type Tone } from '@/ui';

export const reviewTones: Record<ReviewState, Tone> = {
	[ReviewState.UNSPECIFIED]: 'muted',
	[ReviewState.REQUESTED]: 'warning',
	[ReviewState.APPROVED]: 'success',
	[ReviewState.CHANGES_REQUESTED]: 'destructive',
	[ReviewState.COMMENTED]: 'muted'
};

type LabelsProps = { labels: string[]; choices: string[]; editable: boolean; disabled: boolean; onAdd: (label: string) => void; onRemove: (label: string) => void };

export function Labels({ labels, choices, editable, disabled, onAdd, onRemove }: LabelsProps) {
	const left = choices.filter((l) => !labels.includes(l));
	if (!labels.length && !(editable && left.length)) return null;
	return (
		<>
			<SectionTitle title="Labels" />
			<View style={styles.chips}>
				{labels.map((l) =>
					editable ? <Chip key={l} label={l} trailing="xmark" disabled={disabled} accessibilityLabel={`Remove label ${l}`} onPress={() => onRemove(l)} /> : <Chip key={l} label={l} />
				)}
				{editable && !!left.length && (
					<ChoiceMenu key={left.length} value="" options={left.map((l) => [l, l])} onPick={onAdd} accessibilityLabel="Add label">
						<Chip label="Add label" icon="plus" />
					</ChoiceMenu>
				)}
			</View>
		</>
	);
}

type ReviewersProps = { pr: PullRequest; choices: string[]; editable: boolean; disabled: boolean; onAsk: (logins: string[]) => void };

const typed = ' '; // no login has a space

export function Reviewers({ pr, choices, editable, disabled, onAsk }: ReviewersProps) {
	const left = choices.filter((l) => l !== pr.author && !pr.reviewers.some((r) => r.login === l));
	const type = () =>
		Alert.prompt('Ask for review', 'Logins, comma-separated', [
			{ text: 'Cancel', style: 'cancel' },
			{ text: 'Ask', onPress: (text?: string) => logins(text ?? '').length && onAsk(logins(text ?? '')) }
		]);
	return (
		<>
			<SectionTitle title="Reviewers" />
			{pr.reviewers.map((r) => (
				<View key={r.login} style={styles.reviewer} accessible>
					<Text kind="sub" weight="500" style={styles.login}>
						{r.login}
					</Text>
					<Text kind="sub" tone={reviewTones[r.state]}>
						{reviewLabels[r.state]}
					</Text>
				</View>
			))}
			{!pr.reviewers.length && !editable && (
				<Text kind="sub" tone="muted" style={styles.none}>
					None yet.
				</Text>
			)}
			{editable && (
				<View style={styles.chips}>
					{left.length ? (
						<ChoiceMenu key={left.length} value="" options={[...left.map((l): [string, string] => [l, l]), [typed, 'Type a login…']]} onPick={(l) => (l === typed ? type() : onAsk([l]))} accessibilityLabel="Ask for review">
							<Chip label="Ask for review" icon="plus" disabled={disabled} />
						</ChoiceMenu>
					) : (
						<Chip label="Ask for review" icon="plus" disabled={disabled} onPress={type} />
					)}
				</View>
			)}
		</>
	);
}

const styles = StyleSheet.create({
	chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, paddingHorizontal: gutter, paddingVertical: space.xs },
	reviewer: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.s, paddingHorizontal: gutter, paddingVertical: space.s },
	login: { flexGrow: 1 },
	none: { paddingHorizontal: gutter }
});
