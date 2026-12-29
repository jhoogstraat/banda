import { use, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Hold } from '@/features/cards';
import { color, hairline, haptic, Icon, space, Text } from '@/ui';
import { setOpened, useOpen, wasOpened } from './open';

/** One quiet line of the chat that opens: a tool call, a group of them, a setup step. `head` is its line, before the chevron. */
export function Fold({ id, label, head, children }: { id: string; label: string; head: ReactNode; children?: ReactNode }) {
	const key = `${useOpen().id}/${id}`;
	const hold = use(Hold);
	const [open, setOpen] = useState(wasOpened(key));
	const toggle = () => {
		haptic.pick();
		hold();
		setOpened(key, !open);
		setOpen(!open);
	};
	return (
		<View>
			<Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open, disabled: !children }} disabled={!children} onPress={toggle} hitSlop={{ top: 3, bottom: 3 }} style={({ pressed }) => [styles.line, pressed && { opacity: 0.6 }]}>
				{head}
				{!!children && <Icon name={open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" />}
			</Pressable>
			{open && <View style={styles.body}>{children}</View>}
		</View>
	);
}

export const Spinner = () => <ActivityIndicator size="small" style={styles.spinner} />;

/** The words of a quiet line. */
export const Quiet = ({ text, strong, code, fill }: { text: string; strong?: boolean; code?: boolean; fill?: boolean }) => (
	<Text kind={code ? 'code' : 'sub'} tone={strong ? 'default' : 'muted'} weight={strong ? '500' : undefined} numberOfLines={1} style={fill ? styles.fill : styles.shrink}>
		{text}
	</Text>
);

const styles = StyleSheet.create({
	line: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: 38 },
	body: { marginLeft: 8, paddingLeft: space.m, borderLeftWidth: hairline, borderLeftColor: color.border, gap: space.xs, paddingBottom: space.s },
	spinner: { width: 16, height: 16, transform: [{ scale: 0.7 }] },
	fill: { flex: 1 },
	shrink: { flexShrink: 1 }
});
