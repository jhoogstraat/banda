import { StyleSheet, View } from 'react-native';
import { useStore } from '@/state/store';
import { color, Fold, hairline, Icon, radius, Row, space, Text } from '@/ui';
import { useOpen } from './open';

/** The agent's latest task list, while something on it is left to do. */
export function Plan() {
	const plan = useStore(useOpen().state, (s) => s.plan);
	const done = plan.filter((t) => t.status === 'completed').length;
	if (done === plan.length) return null;
	const current = plan.find((t) => t.status === 'in_progress');
	const now = current?.activeForm || current?.content || '';
	return (
		<View style={styles.card}>
			<Fold
				label={`Plan, ${done} of ${plan.length} done${now && `, ${now}`}`}
				head={(open) => (
					<>
						<Icon name="checklist" size={15} tone="muted" />
						<Text kind="sub" weight="600">
							Plan
						</Text>
						<Text kind="sub" tone="muted" digits>
							{done}/{plan.length}
						</Text>
						<Text kind="sub" tone="muted" numberOfLines={1} fill>
							{open ? '' : now}
						</Text>
					</>
				)}
			>
				{plan.map((t, i) => {
					const finished = t.status === 'completed';
					const running = t.status === 'in_progress';
					return (
						<Row key={i} top style={styles.task} accessible accessibilityLabel={`${t.content}${finished ? ', done' : running ? ', in progress' : ''}`}>
							<Icon name={finished ? 'checkmark.circle.fill' : running ? 'circle.inset.filled' : 'circle'} size={14} tone={running ? 'default' : 'muted'} style={styles.mark} />
							<Text kind="sub" tone={finished ? 'muted' : 'default'} weight={running ? '600' : undefined} fill style={finished && styles.done}>
								{(running && t.activeForm) || t.content}
							</Text>
						</Row>
					);
				})}
			</Fold>
		</View>
	);
}

const styles = StyleSheet.create({
	card: { borderWidth: hairline, borderColor: color.border, borderRadius: radius.m, borderCurve: 'continuous', paddingHorizontal: space.m, paddingVertical: 3 },
	task: { paddingBottom: 10 },
	mark: { paddingTop: 3 },
	done: { textDecorationLine: 'line-through' }
});
