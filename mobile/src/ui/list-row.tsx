import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type SFSymbol } from './icon';
import { Column, Row } from './stack';
import { Tap, type TapProps } from './tap';
import { Text } from './text';
import { color, gutter, hairline, space, touch, type TextKind } from './theme';

type Props = Pick<TapProps, 'label' | 'href' | 'style'> & {
	title: ReactNode;
	subtitle?: ReactNode;
	leading?: ReactNode;
	icon?: SFSymbol;
	/** Text or a view at the end. */
	trailing?: ReactNode;
	/** It opens a page. */
	chevron?: boolean;
	lines?: number;
	onPress?: () => void;
};

/** A list row: one or two lines, something before and after. */
export function ListRow({ title, subtitle, leading, icon, trailing, chevron, lines = 1, style, ...tap }: Props) {
	const cut = lines === 1 ? { oneLine: true } : { numberOfLines: lines };
	const said = (text: ReactNode, kind: TextKind) => (typeof text === 'string' ? <Text kind={kind} tone={kind === 'sub' ? 'muted' : 'default'} {...cut}>{text}</Text> : text);
	const row = (
		<Row gap={space.m} style={[styles.row, style]}>
			{leading ?? (icon && <Icon name={icon} size={18} tone="muted" style={styles.icon} />)}
			<Column gap={1} fill>
				{said(title, 'body')}
				{said(subtitle, 'sub')}
			</Column>
			{typeof trailing === 'string' ? (
				<Text kind="sub" tone="muted" numberOfLines={1} style={styles.trailing}>
					{trailing}
				</Text>
			) : (
				trailing
			)}
			{chevron && <Icon name="chevron.right" size={13} color={color.faint} weight="semibold" />}
		</Row>
	);
	return tap.onPress || tap.href ? <Tap fills {...tap}>{row}</Tap> : row;
}

/** The line between rows, from where their text starts. */
export const Separator = ({ inset = gutter }: { inset?: number }) => <View style={[styles.separator, { marginLeft: inset }]} />;

export const SectionTitle = ({ title, trailing, style }: { title: string; trailing?: ReactNode; style?: StyleProp<ViewStyle> }) => (
	<Row style={[styles.section, style]}>
		<Text kind="sub" weight="600" tone="muted" accessibilityRole="header" fill>
			{title}
		</Text>
		{trailing}
	</Row>
);

const styles = StyleSheet.create({
	row: { minHeight: touch, paddingHorizontal: gutter, paddingVertical: space.s },
	icon: { width: 26, alignItems: 'center' },
	trailing: { maxWidth: '45%' },
	separator: { height: hairline, backgroundColor: color.border },
	section: { paddingHorizontal: gutter, paddingTop: space.xl, paddingBottom: space.s }
});
