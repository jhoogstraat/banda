import type { ComponentRef, Ref } from 'react';
import { TextInput, type TextInputProps } from 'react-native';
import { caret, color, radius, sheet, space, touch, type } from './theme';

/** A text field in a React Native page (forms use @expo/ui's). */
export const Field = ({ style, multiline, ref, ...props }: TextInputProps & { ref?: Ref<ComponentRef<typeof TextInput>> }) => (
	<TextInput ref={ref} placeholderTextColor={color.mutedFg} {...caret} multiline={multiline} maxFontSizeMultiplier={2} {...props} style={[styles.field, multiline && styles.tall, style]} />
);

const styles = sheet(() => ({
	field: { ...type.body, lineHeight: undefined, color: color.fg, backgroundColor: color.muted, borderRadius: radius.m, borderCurve: 'continuous', minHeight: touch, paddingHorizontal: space.m, paddingVertical: 10 },
	tall: { minHeight: 96, textAlignVertical: 'top' }
}));
