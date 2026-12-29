import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useStore } from '@/state/store';
import { color, hairline, haptic, Icon, radius, space, Text, touch } from '@/ui';
import { useOpen } from './open';

/** The agent's latest task list, while something on it is left to do. */
export function Plan() {
	const plan = useStore(useOpen().state, (s) => s.plan);
	const [open, setOpen] = useState(false);
	const done = plan.filter((t) => t.status === 'completed').length;
	if (done === plan.length) return null;
	const current = plan.find((t) => t.status === 'in_progress');
	const now = current?.activeForm || current?.content || '';
	return (
		<View style={styles.card}>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={`Plan, ${done} of ${plan.length} done${now ? `, ${now}` : ''}`}
				accessibilityState={{ expanded: open }}
				onPress={() => {
					haptic.pick();
					setOpen(!open);
				}}
				style={({ pressed }) => [styles.head, pressed && { opacity: 0.6 }]}
			>
				<Icon name="checklist" size={15} tone="muted" />
				<Text kind="sub" weight="600">
					Plan
				</Text>
				<Text kind="sub" tone="muted" style={styles.count}>
					{done}/{plan.length}
				</Text>
				<Text kind="sub" tone="muted" numberOfLines={1} style={styles.now}>
					{open ? '' : now}
				</Text>
				<Icon name={open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" />
			</Pressable>
			{open &&
				plan.map((t, i) => {
					const finished = t.status === 'completed';
					const running = t.status === 'in_progress';
					return (
						<View key={i} style={styles.task} accessible accessibilityLabel={`${t.content}${finished ? ', done' : running ? ', in progress' : ''}`}>
							<Icon name={finished ? 'checkmark.circle.fill' : running ? 'circle.inset.filled' : 'circle'} size={14} tone={running ? 'default' : 'muted'} style={styles.mark} />
							<Text kind="sub" tone={finished ? 'muted' : 'default'} weight={running ? '600' : undefined} style={[styles.now, finished && styles.done]}>
								{running ? t.activeForm || t.content : t.content}
							</Text>
						</View>
					);
				})}
		</View>
	);
}

const styles = StyleSheet.create({
	card: { borderWidth: hairline, borderColor: color.border, borderRadius: radius.m, borderCurve: 'continuous', paddingHorizontal: space.m, paddingBottom: 1 },
	head: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: touch },
	count: { fontVariant: ['tabular-nums'] },
	now: { flex: 1 },
	task: { flexDirection: 'row', gap: space.s, paddingBottom: 10 },
	mark: { paddingTop: 3 },
	done: { textDecorationLine: 'line-through' }
});
