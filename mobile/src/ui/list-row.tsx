import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type SFSymbol } from './icon';
import { Text } from './text';
import { color, gutter, hairline, space, touch, type Tone } from './theme';

type Props = {
	title: ReactNode;
	subtitle?: ReactNode;
	leading?: ReactNode;
	icon?: SFSymbol;
	/** Text or a view at the end. */
	trailing?: ReactNode;
	/** It opens a page. */
	chevron?: boolean;
	tone?: Tone;
	/** Quiet: read, or not mine to act on. */
	muted?: boolean;
	lines?: number;
	/** Inside a Group. */
	inset?: boolean;
	onPress?: () => void;
	onLongPress?: () => void;
	disabled?: boolean;
	accessibilityLabel?: string;
	accessibilityActions?: { name: string; label: string }[];
	onAccessibilityAction?: (e: AccessibilityActionEvent) => void;
	style?: StyleProp<ViewStyle>;
};

/** A list row: one or two lines, something before and after. */
export function ListRow({ title, subtitle, leading, icon, trailing, chevron, tone = 'default', muted, lines = 1, onPress, onLongPress, disabled, style, ...a11y }: Props) {
	const cut = lines === 1 ? { oneLine: true } : { numberOfLines: lines };
	const inner = (
		<>
			{leading ?? (icon && <Icon name={icon} size={18} tone={tone === 'default' ? 'muted' : tone} style={styles.icon} />)}
			<View style={styles.text}>
				{typeof title === 'string' ? (
					<Text kind="body" tone={muted ? 'muted' : tone} {...cut}>
						{title}
					</Text>
				) : (
					title
				)}
				{typeof subtitle === 'string' ? (
					<Text kind="sub" tone="muted" {...cut}>
						{subtitle}
					</Text>
				) : (
					subtitle
				)}
			</View>
			{typeof trailing === 'string' ? (
				<Text kind="sub" tone="muted" numberOfLines={1} style={styles.trailing}>
					{trailing}
				</Text>
			) : (
				trailing
			)}
			{chevron && <Icon name="chevron.right" size={13} color={color.faint} weight="semibold" />}
		</>
	);
	if (!onPress && !onLongPress) return <View style={[styles.row, style]}>{inner}</View>;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ disabled }}
			{...a11y}
			disabled={disabled}
			onPress={onPress}
			onLongPress={onLongPress}
			style={({ pressed }) => [styles.row, pressed && { backgroundColor: color.pressed }, disabled && { opacity: 0.4 }, style]}
		>
			{inner}
		</Pressable>
	);
}

/** The line between rows, from where their text starts. */
export const Separator = ({ inset = gutter }: { inset?: number }) => <View style={[styles.separator, { marginLeft: inset }]} />;

export function SectionTitle({ title, trailing, style }: { title: string; trailing?: ReactNode; style?: StyleProp<ViewStyle> }) {
	return (
		<View style={[styles.section, style]}>
			<Text kind="sub" weight="600" tone="muted" accessibilityRole="header" style={styles.text}>
				{title}
			</Text>
			{trailing}
		</View>
	);
}

const styles = StyleSheet.create({
	row: { flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: touch, paddingHorizontal: gutter, paddingVertical: 10 },
	icon: { width: 26, alignItems: 'center' },
	text: { flex: 1, gap: 1 },
	trailing: { maxWidth: '45%' },
	separator: { height: hairline, backgroundColor: color.border },
	section: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: gutter, paddingTop: space.xl, paddingBottom: space.s, gap: space.s }
});
