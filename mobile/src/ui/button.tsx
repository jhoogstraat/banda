import { ActivityIndicator, Platform, Pressable, StyleSheet, type ColorValue, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type SFSymbol } from './icon';
import { Text } from './text';
import { color, radius, softs, space, tones, touch, type Tone } from './theme';

const ios = Platform.OS === 'ios';
/** A press fades a button on iOS; on Android a ripple in the color of its text runs over it. */
const ripple = (ink: ColorValue) => (ios ? undefined : { color: `${ink as string}2E`, foreground: true });

type Look = 'filled' | 'soft' | 'plain' | 'attention';
type Props = Omit<PressableProps, 'children' | 'style'> & {
	title: string;
	icon?: SFSymbol;
	look?: Look;
	/** Colors a soft or plain button: a destructive one is red. */
	tone?: Tone;
	small?: boolean;
	busy?: boolean;
	/** As wide as its parent. */
	wide?: boolean;
	style?: StyleProp<ViewStyle>;
};

export function Button({ title, icon, look = 'soft', tone = 'default', small, busy, wide, disabled, style, ...props }: Props) {
	const off = disabled || busy;
	const fill = look === 'filled' ? (tone === 'destructive' ? color.destructive : color.primary) : look === 'attention' ? color.attention : look === 'soft' ? softs[tone] : undefined;
	const ink = look === 'filled' ? color.onPrimary : look === 'attention' ? color.onAttention : tones[tone];
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ disabled: !!off, busy }}
			disabled={off}
			// A small button still takes a touch of full size.
			hitSlop={small ? (ios ? 6 : 7) : 0}
			android_ripple={ripple(ink)}
			{...props}
			style={({ pressed }) => [styles.button, small && styles.small, look === 'plain' && styles.plain, wide && styles.wide, { backgroundColor: fill, opacity: off ? 0.4 : pressed && ios ? 0.65 : 1 }, style]}
		>
			{busy ? <ActivityIndicator size="small" color={ink} /> : icon && <Icon name={icon} size={small ? 14 : 16} color={ink} />}
			<Text kind={small ? 'sub' : 'callout'} weight="600" style={{ color: ink }} numberOfLines={2} center>
				{title}
			</Text>
		</Pressable>
	);
}

type IconProps = Omit<PressableProps, 'children' | 'style'> & {
	icon: SFSymbol;
	/** What VoiceOver says. */
	label: string;
	size?: number;
	tone?: Tone;
	look?: 'filled' | 'soft' | 'plain';
	busy?: boolean;
	style?: StyleProp<ViewStyle>;
};

/** A round icon button, 44 pt to the touch. */
export function IconButton({ icon, label, size = 18, tone = 'default', look = 'plain', busy, disabled, style, ...props }: IconProps) {
	const off = disabled || busy;
	const ink = look === 'filled' ? color.onPrimary : tones[tone];
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={{ disabled: !!off, busy }}
			disabled={off}
			hitSlop={6}
			android_ripple={ripple(ink)}
			{...props}
			style={({ pressed }) => [styles.icon, look === 'filled' && { backgroundColor: color.primary }, look === 'soft' && { backgroundColor: color.muted }, { opacity: off ? 0.35 : pressed && ios ? 0.6 : 1 }, style]}
		>
			{busy ? <ActivityIndicator size="small" color={ink} /> : <Icon name={icon} size={size} color={ink} />}
		</Pressable>
	);
}

const styles = StyleSheet.create({
	button: { overflow: ios ? undefined : 'hidden', minHeight: touch, paddingHorizontal: space.l, paddingVertical: space.s, borderRadius: radius.full, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
	small: { minHeight: 34, paddingHorizontal: space.m, paddingVertical: 5 },
	plain: { paddingHorizontal: space.s },
	wide: { alignSelf: 'stretch' },
	icon: { overflow: ios ? undefined : 'hidden', width: 36, height: 36, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' }
});
