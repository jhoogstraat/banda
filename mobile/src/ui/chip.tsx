import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type SFSymbol } from './icon';
import { Text } from './text';
import { color, radius, softs, space, tones, type Tone } from './theme';

type Props = {
	label: string;
	icon?: SFSymbol;
	/** An icon at the end: a chevron on a menu, a cross on a filter. */
	trailing?: SFSymbol;
	tone?: Tone;
	/** A filter that is on: filled. */
	selected?: boolean;
	onPress?: () => void;
	disabled?: boolean;
	accessibilityLabel?: string;
	style?: StyleProp<ViewStyle>;
};

/** A pill: a filter, a setting's value, a state. Pressable when it has `onPress`. */
export function Chip({ label, icon, trailing, tone = 'default', selected, onPress, disabled, accessibilityLabel, style }: Props) {
	const ink = selected ? color.onPrimary : tones[tone];
	const look = [styles.chip, { backgroundColor: selected ? color.primary : softs[tone] }, style];
	const inner = (
		<>
			{icon && <Icon name={icon} size={13} color={ink} />}
			<Text kind="sub" weight="500" numberOfLines={1} style={[{ color: ink }, styles.label]}>
				{label}
			</Text>
			{trailing && <Icon name={trailing} size={10} color={ink} />}
		</>
	);
	if (!onPress) return <View style={look} accessible accessibilityLabel={accessibilityLabel ?? label}>{inner}</View>;
	return (
		<Pressable
			onPress={onPress}
			disabled={disabled}
			hitSlop={6}
			accessibilityRole="button"
			accessibilityLabel={accessibilityLabel ?? label}
			accessibilityState={{ selected, disabled }}
			style={({ pressed }) => [look, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}
		>
			{inner}
		</Pressable>
	);
}

const styles = StyleSheet.create({
	chip: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32, paddingHorizontal: space.m, paddingVertical: 4, borderRadius: radius.full, alignSelf: 'flex-start' },
	label: { flexShrink: 1 }
});
