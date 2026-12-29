import { Text as Native, useWindowDimensions, type TextProps, type TextStyle } from 'react-native';
import { tones, type, type TextKind, type Tone } from './theme';

export type Props = TextProps & { kind?: TextKind; tone?: Tone; weight?: TextStyle['fontWeight']; center?: boolean; /** Cut after one line, or two at the large accessibility sizes, where one holds only a few words. */ oneLine?: boolean };

/** All text in the app: a kind (size) and a tone (color), growing with Dynamic Type. */
export function Text({ kind = 'body', tone = 'default', weight, center, oneLine, style, ...props }: Props) {
	const { fontScale } = useWindowDimensions();
	return (
		<Native
			// Past twice the size a phone's width holds only a word or two of the big ones.
			maxFontSizeMultiplier={kind === 'largeTitle' || kind === 'title' ? 1.6 : 2.4}
			numberOfLines={oneLine ? (fontScale >= 1.6 ? 2 : 1) : undefined}
			{...props}
			style={[type[kind], { color: tones[tone] }, weight && { fontWeight: weight }, center && { textAlign: 'center' }, style]}
		/>
	);
}
