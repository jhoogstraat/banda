import { Text as Native, useWindowDimensions, type TextProps, type TextStyle } from 'react-native';
import { color, sheet, tones, type, type TextKind, type Tone } from './theme';

export type Props = TextProps & { kind?: TextKind; tone?: Tone; weight?: TextStyle['fontWeight']; center?: boolean; /** Takes the room that is left in a row, or gives way in it. */ fill?: boolean; shrink?: boolean; /** Numbers that keep their width as they change. */ digits?: boolean; /** Cut after one line, or two at the large accessibility sizes, where one holds only a few words. */ oneLine?: boolean };

const styles = sheet(() => ({ marker: { backgroundColor: color.attention, color: color.onAttention, fontWeight: '600' } }));

/** All text in the app: a kind (size) and a tone (color), growing with Dynamic Type. `attention`: on the yellow marker, for what waits on a person. */
export function Text({ kind = 'body', tone = 'default', weight, center, fill, shrink, digits, oneLine, style, children, ...props }: Props) {
	const { fontScale } = useWindowDimensions();
	return (
		<Native
			// Past twice the size a phone's width holds only a word or two of the big ones.
			maxFontSizeMultiplier={kind === 'largeTitle' || kind === 'title' ? 1.6 : 2.4}
			numberOfLines={oneLine ? (fontScale >= 1.6 ? 2 : 1) : undefined}
			{...props}
			style={[type[kind], { color: tones[tone] }, weight && { fontWeight: weight }, center && { textAlign: 'center' }, fill && { flex: 1 }, shrink && { flexShrink: 1 }, digits && { fontVariant: ['tabular-nums'] }, style]}
		>
			{tone === 'attention' ? <Native style={styles.marker}>{'\u00a0'}{children}{'\u00a0'}</Native> : children}
		</Native>
	);
}
