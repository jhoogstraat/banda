import { StyleSheet, View, type ViewProps } from 'react-native';
import { Icon, type SFSymbol } from './icon';
import { Row } from './stack';
import { Text } from './text';
import { color, hairline, radius, space, type Tone } from './theme';

/** A framed block in a list or the chat. */
export const Card = ({ style, ...props }: ViewProps) => <View {...props} style={[styles.card, style]} />;

/** One line that says something about what is around it: an error, a note. */
export const Note = ({ text, icon, tone = 'muted', ...props }: ViewProps & { text: string; icon?: SFSymbol; tone?: Tone }) => (
	<Row gap={6} top {...props}>
		{icon && <Icon name={icon} size={14} tone={tone} style={styles.icon} />}
		<Text kind="sub" tone={tone} fill>
			{text}
		</Text>
	</Row>
);

/** What failed, in the API's words. Announced by VoiceOver. Nothing without a text. */
export const ErrorText = ({ text, ...props }: ViewProps & { text?: string }) => (text ? <Note {...props} text={text} icon="exclamationmark.circle" tone="destructive" accessibilityRole="alert" /> : null);

const styles = StyleSheet.create({
	card: { backgroundColor: color.card, borderRadius: radius.l, borderCurve: 'continuous', borderWidth: hairline, borderColor: color.border, padding: space.l, gap: space.m },
	icon: { paddingTop: 3 }
});
