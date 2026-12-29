import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Avatar, color, Glass, Icon, mono, space, Text, touch } from '@/ui';
import type { Suggestion } from '@web/compose.ts';

/** Who to mention, or the agent's commands, over the box while one is being typed. */
export function Suggestions({ list, onPick }: { list: Suggestion[]; onPick: (s: Suggestion) => void }) {
	if (!list.length) return null;
	return (
		<View style={styles.margin} pointerEvents="box-none">
			<Glass style={styles.list}>
				{/* A tap picks at once: the keyboard stays. */}
				<ScrollView keyboardShouldPersistTaps="always" accessibilityLabel={list[0].slash ? 'Commands' : 'People'}>
					{list.map((s) => (
						<Pressable key={s.id ?? s.name} accessibilityRole="button" accessibilityLabel={s.slash ? `/${s.name}, ${s.slash.description}` : s.name} onPress={() => onPick(s)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: color.pressed }]}>
							{s.slash ? (
								<View style={styles.command}>
									<Text style={{ fontFamily: mono }}>
										/{s.name} <Text tone="muted" kind="sub" style={{ fontFamily: mono }}>{s.slash.argumentHint}</Text>
									</Text>
									{!!s.slash.description && (
										<Text kind="foot" tone="muted" numberOfLines={2}>
											{s.slash.description}
										</Text>
									)}
								</View>
							) : (
								<>
									{s.id ? <Avatar name={s.name} size={26} /> : <Icon name="sparkles" size={18} style={styles.agent} />}
									<Text numberOfLines={1} style={styles.command}>
										{s.name}
									</Text>
								</>
							)}
						</Pressable>
					))}
				</ScrollView>
			</Glass>
		</View>
	);
}

const styles = StyleSheet.create({
	margin: { paddingHorizontal: space.m, paddingBottom: space.s },
	list: { maxHeight: 220, overflow: 'hidden' },
	row: { minHeight: touch, flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingVertical: space.s },
	agent: { width: 26, alignItems: 'center' },
	command: { flex: 1 }
});
