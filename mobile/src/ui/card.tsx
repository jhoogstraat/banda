import { StyleSheet, View, type ViewProps } from 'react-native';
import { Icon, type SFSymbol } from './icon';
import { Text } from './text';
import { color, hairline, radius, space, type Tone } from './theme';

/** A framed block in a list or the chat. `waiting`: it blocks a person, the one thing that is yellow. */
export function Card({ waiting, style, ...props }: ViewProps & { waiting?: boolean }) {
	return <View {...props} style={[styles.card, waiting && styles.waiting, style]} />;
}

/** One line that says something about what is around it: an error, a note. */
export function Note({ text, icon, tone = 'muted', children, style, ...props }: ViewProps & { text: string; icon?: SFSymbol; tone?: Tone }) {
	return (
		<View {...props} style={[styles.note, style]}>
			{icon && <Icon name={icon} size={14} tone={tone} style={styles.icon} />}
			<Text kind="sub" tone={tone} style={styles.text}>
				{text}
			</Text>
			{children}
		</View>
	);
}

/** What failed, in the API's words. Announced by VoiceOver. Nothing without a text. */
export const ErrorText = ({ text, ...props }: ViewProps & { text?: string }) => (text ? <Note {...props} text={text} icon="exclamationmark.circle" tone="destructive" accessibilityRole="alert" /> : null);

const styles = StyleSheet.create({
	card: { backgroundColor: color.card, borderRadius: radius.l, borderCurve: 'continuous', borderWidth: hairline, borderColor: color.border, padding: space.l, gap: space.m },
	waiting: { borderColor: color.attention, borderWidth: 1.5 },
	note: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
	icon: { paddingTop: 3 },
	text: { flex: 1 }
});
