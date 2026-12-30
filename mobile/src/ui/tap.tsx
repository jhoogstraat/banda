import { Platform, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { router, type Href } from 'expo-router';
import { color } from './theme';

export type TapProps = Omit<PressableProps, 'style'> & {
	/** What VoiceOver says it is, and what it does. */
	label?: string;
	hint?: string;
	/** The page it opens. */
	href?: Href;
	/** It folds something open, or did. */
	open?: boolean;
	/** A press fills it, as in a list (on Android with a ripple); else it fades. */
	fills?: boolean;
	style?: StyleProp<ViewStyle>;
};

/** Anything a finger can press. */
export const Tap = ({ label, hint, href, open, fills, disabled, style, ...props }: TapProps) => (
	<Pressable
		accessibilityRole={href ? 'link' : 'button'}
		accessibilityLabel={label}
		accessibilityHint={hint}
		accessibilityState={{ disabled: !!disabled, expanded: open }}
		disabled={disabled}
		onPress={href ? () => router.push(href) : undefined}
		android_ripple={fills ? { color: color.pressed } : undefined}
		{...props}
		style={({ pressed }) => [style, pressed && (!fills ? { opacity: 0.6 } : Platform.OS === 'ios' && { backgroundColor: color.pressed })]}
	/>
);
