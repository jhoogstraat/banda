import { Pressable, StyleSheet } from 'react-native';
import { haptic } from './haptics';
import { Icon } from './icon';
import { Text } from './text';
import { color, gutter, space, touch } from './theme';

/** A quiet line that unfolds what it counts: "Snoozed 3". */
export function Shelf({ title, count, open, onToggle, inset = gutter }: { title: string; count?: number; open: boolean; onToggle: () => void; inset?: number }) {
	return (
		<Pressable
			onPress={() => (haptic.pick(), onToggle())}
			accessibilityRole="button"
			accessibilityLabel={count === undefined ? title : `${title}, ${count}`}
			accessibilityState={{ expanded: open }}
			style={({ pressed }) => [styles.shelf, { paddingHorizontal: inset }, pressed && { backgroundColor: color.pressed }]}
		>
			<Text kind="sub" tone="muted" weight="500" style={styles.title}>
				{title}
			</Text>
			<Text kind="sub" tone="muted" style={styles.count}>
				{count}
			</Text>
			<Icon name={open ? 'chevron.down' : 'chevron.right'} size={12} color={color.mutedFg} weight="semibold" />
		</Pressable>
	);
}

const styles = StyleSheet.create({
	shelf: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: touch },
	title: { flex: 1 },
	count: { fontVariant: ['tabular-nums'] }
});
