import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useWindowDimensions, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import type { SFSymbol } from './symbols';
import { tones, type Tone } from './theme';

export type { SFSymbol };
export type IconProps = { name: SFSymbol; size?: number; tone?: Tone; color?: ColorValue; weight?: SymbolViewProps['weight']; style?: StyleProp<ViewStyle>; pulse?: boolean };

/** A symbol that grows with the text beside it. Decoration to a screen reader: the control around it carries the label. */
export function Icon({ name, size = 18, tone = 'default', color, weight = 'medium', style, pulse }: IconProps) {
	const { fontScale } = useWindowDimensions();
	const s = Math.round(size * Math.min(fontScale, 1.6));
	return (
		<View style={style} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
			<SymbolView name={name} size={s} tintColor={color ?? tones[tone]} weight={weight} resizeMode="scaleAspectFit" animationSpec={pulse ? { effect: { type: 'pulse' }, repeating: true } : undefined} />
		</View>
	);
}

/** A symbol as the native header and the tab bar take it. */
export const barIcon = (name: SFSymbol) => name;
