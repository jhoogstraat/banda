import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Host, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, labelsHidden, tint } from '@expo/ui/swift-ui/modifiers';
import { where, type Comment } from '@web/diff.ts';
import { ReviewComment } from '@/features/cards';
import { color, FoldLine, Row, space, Text, touch, type } from '@/ui';

type Props = {
	list: Comment[];
	/** Ask the agent to address it. */
	ask: boolean;
	onAsk: (ask: boolean) => void;
	onChange: (list: Comment[]) => void;
};

/** The comments on the diff that go out with the next message, folded to their count; unfolded each can be changed or dropped. */
export function Review({ list, ask, onAsk, onChange }: Props) {
	const [open, setOpen] = useState(false);
	if (!list.length) return null;
	return (
		<View style={styles.review}>
			<Row>
				<FoldLine open={open} onToggle={() => setOpen(!open)} style={styles.fill}>
					<Text kind="sub" weight="600" shrink>
						{list.length} pending comment{list.length > 1 ? 's' : ''}
					</Text>
				</FoldLine>
				<Text kind="sub" tone="muted">
					Ask @agent
				</Text>
				<Host matchContents>
					<Toggle isOn={ask} onIsOnChange={onAsk} label="Ask @agent" modifiers={[labelsHidden(), tint(color.success), accessibilityLabel('Ask the agent to address it')]} />
				</Host>
			</Row>
			{open && (
				<ScrollView style={styles.list} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.s }}>
					{list.map((c, i) => (
						<ReviewComment key={i} comment={c} onRemove={() => onChange(list.filter((_, j) => j !== i))}>
							<TextInput
								multiline
								value={c.body}
								onChangeText={(body) => onChange(list.map((x, j) => (j === i ? { ...x, body } : x)))}
								accessibilityLabel={`Comment on ${where(c)}`}
								selectionColor={color.fg}
								maxFontSizeMultiplier={2}
								style={styles.body}
							/>
						</ReviewComment>
					))}
				</ScrollView>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	review: { paddingHorizontal: space.l, paddingTop: space.s },
	fill: { flex: 1 },
	list: { maxHeight: 220 },
	body: { ...type.sub, lineHeight: undefined, color: color.fg, paddingHorizontal: space.m, paddingVertical: space.s, minHeight: touch }
});
