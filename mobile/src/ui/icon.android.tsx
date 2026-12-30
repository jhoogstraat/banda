import { useEffect } from 'react';
import { useWindowDimensions, View, type ColorValue, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { bitmaps, drawables, paths } from './drawings';
import { symbols, type SFSymbol, type tabSymbols } from './symbols';
import { tones, type Tone } from './theme';

export type { SFSymbol };
export type IconProps = { name: SFSymbol; size?: number; tone?: Tone; color?: ColorValue; /** SF Symbols only. */ weight?: string; style?: StyleProp<ViewStyle>; pulse?: boolean };

// A Material Symbol leaves a margin in its box that an SF Symbol of the same size doesn't.
const margin = 1.2;

/** A symbol that grows with the text beside it. Decoration to a screen reader: the control around it carries the label. */
export function Icon({ name, size = 18, tone = 'default', color, style, pulse }: IconProps) {
	const { fontScale } = useWindowDimensions();
	const s = Math.round(size * margin * Math.min(fontScale, 1.6));
	const drawing = (
		<Svg width={s} height={s} viewBox="0 0 960 960">
			<Path d={paths[symbols[name]]} fill={color ?? tones[tone]} />
		</Svg>
	);
	return (
		<View style={style} accessible={false} importantForAccessibility="no-hide-descendants">
			{pulse ? <Pulse>{drawing}</Pulse> : drawing}
		</View>
	);
}

function Pulse({ children }: { children: React.ReactNode }) {
	const still = useReducedMotion();
	const opacity = useSharedValue(1);
	useEffect(() => {
		if (!still) opacity.value = withRepeat(withTiming(0.35, { duration: 800 }), -1, true);
		return () => cancelAnimation(opacity);
	}, [still, opacity]);
	return <Animated.View style={useAnimatedStyle(() => ({ opacity: opacity.value }))}>{children}</Animated.View>;
}

/** A symbol as Compose takes it. */
export const drawable = (name: SFSymbol): ImageSourcePropType => drawables[symbols[name]];

/** A symbol as the native header takes it. */
export const barIcon = drawable;

/** A symbol as the tab bar takes it. */
export const tabIcon = (name: (typeof tabSymbols)[number]): ImageSourcePropType => bitmaps[symbols[name]];
