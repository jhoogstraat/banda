import { Platform, ScrollView } from 'react-native';
import { useStore } from '@/state/store';
import { color, Fold, Glass, hairline, Icon, radius, Row, sheet, space, Text } from '@/ui';
import { useOpen } from './open';

/** The agent's latest task list, over the composer while something on it is left to do. */
export function Plan() {
	const plan = useStore(useOpen().state, (s) => s.plan);
	const done = plan.filter((t) => t.status === 'completed').length;
	if (done === plan.length) return null;
	const current = plan.find((t) => t.status === 'in_progress');
	const now = current?.activeForm || current?.content || '';
	return (
		<Glass style={styles.card}>
			<Fold
				label={`Plan, ${done} of ${plan.length} done${now && `, ${now}`}`}
				head={(open) => (
					<>
						<Icon name="checklist" size={15} tone="muted" />
						<Text kind="sub" weight="600">
							Plan
						</Text>
						<Text kind="sub" tone="muted" digits>
							{done}/{plan.length} done
						</Text>
						<Text kind="sub" tone="muted" numberOfLines={1} fill>
							{open ? '' : now}
						</Text>
					</>
				)}
			>
				<ScrollView style={styles.tasks}>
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
				</ScrollView>
			</Fold>
		</Glass>
	);
}

const styles = sheet(() => ({
	card: { ...(Platform.OS === 'ios' && { borderWidth: hairline, borderColor: color.border }), borderRadius: radius.l, borderCurve: 'continuous', paddingHorizontal: space.m },
	tasks: { maxHeight: 220 },
	task: { paddingBottom: space.s },
	mark: { paddingTop: 3 },
	done: { textDecorationLine: 'line-through' }
}));
