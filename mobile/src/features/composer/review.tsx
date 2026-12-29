import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Host, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, labelsHidden, tint } from '@expo/ui/swift-ui/modifiers';
import type { Comment } from '@web/diff.ts';
import { color, hairline, Icon, IconButton, mono, radius, space, Text, touch, type } from '@/ui';
import { where } from '@web/diff.ts';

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
			<View style={styles.head}>
				<Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.count}>
					<Icon name={open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" />
					<Text kind="sub" weight="600" style={styles.fill}>
						{list.length} pending comment{list.length > 1 ? 's' : ''}
					</Text>
				</Pressable>
				<Text kind="sub" tone="muted">
					Ask @agent
				</Text>
				<Host matchContents>
					<Toggle isOn={ask} onIsOnChange={onAsk} label="Ask @agent" modifiers={[labelsHidden(), tint(color.success), accessibilityLabel('Ask the agent to address it')]} />
				</Host>
			</View>
			{open && (
				<ScrollView style={styles.list} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.s }}>
					{list.map((c, i) => (
						<View key={i} style={styles.comment}>
							<View style={styles.where}>
								<Text kind="caption" numberOfLines={1} style={[styles.fill, { fontFamily: mono }]}>
									{where(c)}
								</Text>
								<IconButton icon="xmark" size={11} tone="muted" label={`Remove the comment on ${where(c)}`} onPress={() => onChange(list.filter((_, j) => j !== i))} />
							</View>
							{!!c.code && (
								<Text kind="caption" tone="muted" numberOfLines={4} style={styles.code}>
									{c.code}
								</Text>
							)}
							<TextInput
								multiline
								value={c.body}
								onChangeText={(body) => onChange(list.map((x, j) => (j === i ? { ...x, body } : x)))}
								accessibilityLabel={`Comment on ${where(c)}`}
								selectionColor={color.fg}
								maxFontSizeMultiplier={2}
								style={styles.body}
							/>
						</View>
					))}
				</ScrollView>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	review: { paddingHorizontal: space.l, paddingTop: space.s },
	head: { flexDirection: 'row', alignItems: 'center', gap: space.s },
	count: { flex: 1, minHeight: touch, flexDirection: 'row', alignItems: 'center', gap: 6 },
	fill: { flex: 1 },
	list: { maxHeight: 220 },
	comment: { borderWidth: hairline, borderColor: color.border, borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.card, overflow: 'hidden' },
	where: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.m, backgroundColor: color.muted },
	code: { fontFamily: mono, paddingHorizontal: space.m, paddingTop: space.s },
	body: { ...type.sub, lineHeight: undefined, color: color.fg, paddingHorizontal: space.m, paddingVertical: space.s, minHeight: touch }
});
