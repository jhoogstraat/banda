import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type SFSymbol } from './icon';
import { Row } from './stack';
import { Tap } from './tap';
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
	const inner = (
		<Row gap={space.xs} style={[styles.chip, { backgroundColor: selected ? color.primary : softs[tone] }]}>
			{icon && <Icon name={icon} size={13} color={ink} />}
			<Text kind="sub" weight="500" numberOfLines={1} shrink style={{ color: ink }}>
				{label}
			</Text>
			{trailing && <Icon name={trailing} size={10} color={ink} />}
		</Row>
	);
	if (!onPress) return <View style={[styles.around, style]} accessible accessibilityLabel={accessibilityLabel ?? label}>{inner}</View>;
	return (
		<Tap label={accessibilityLabel ?? label} onPress={onPress} disabled={disabled} hitSlop={6} accessibilityState={{ selected, disabled }} style={[styles.around, disabled && { opacity: 0.4 }, style]}>
			{inner}
		</Tap>
	);
}

const styles = StyleSheet.create({
	around: { alignSelf: 'flex-start' },
	chip: { minHeight: 32, paddingHorizontal: space.m, paddingVertical: space.xs, borderRadius: radius.full }
});
