import { createContext, use, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { haptic } from './haptics';
import { Icon } from './icon';
import { Row } from './stack';
import { Tap, type TapProps } from './tap';
import { Text } from './text';
import { gutter, space, touch } from './theme';

/** Call it before something opens on a tap: the chat, which else follows its end, then leaves what was tapped where it is. */
export const Hold = createContext(() => {});

type LineProps = TapProps & { open: boolean; onToggle: () => void; children: ReactNode };

/** A line with a chevron that opens what comes after it. */
export function FoldLine({ open, onToggle, disabled, style, children, ...props }: LineProps) {
	const hold = use(Hold);
	const toggle = () => {
		haptic.pick();
		hold();
		onToggle();
	};
	return (
		<Tap hitSlop={{ top: 3, bottom: 3 }} {...props} open={open} disabled={disabled} onPress={toggle} style={style}>
			<Row style={styles.line}>
				{children}
				{!disabled && <Icon name={open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" />}
			</Row>
		</Tap>
	);
}

const opened = new Set<string>();

type Props = {
	/** What VoiceOver says of the line, if not its words. */
	label?: string;
	head: ReactNode | ((open: boolean) => ReactNode);
	/** Remembers by this that it is open: a list drops the rows that are far away. */
	id?: string;
	start?: boolean;
	style?: StyleProp<ViewStyle>;
	/** Nothing: there is only the line. */
	children?: ReactNode;
};

/** Something folded to one line. */
export function Fold({ label, head, id = '', start = false, style, children }: Props) {
	const [open, setOpen] = useState(start || opened.has(id));
	const toggle = () => {
		if (id) opened[open ? 'delete' : 'add'](id);
		setOpen(!open);
	};
	return (
		<View>
			<FoldLine label={label} open={open} onToggle={toggle} disabled={!children}>
				{typeof head === 'function' ? head(open) : head}
			</FoldLine>
			{open && !!children && <View style={style}>{children}</View>}
		</View>
	);
}

/** A quiet line of a list that folds what it counts: "Snoozed 3". The list has what it opens. */
export const Shelf = ({ title, count, inset = gutter, ...props }: Omit<LineProps, 'children'> & { title: string; count?: number; inset?: number }) => (
	<FoldLine {...props} fills label={count === undefined ? title : `${title}, ${count}`} style={{ paddingHorizontal: inset, paddingVertical: space.xs }}>
		<Text kind="sub" tone="muted" weight="500" fill>
			{title}
		</Text>
		<Text kind="sub" tone="muted" digits>
			{count}
		</Text>
	</FoldLine>
);

const styles = StyleSheet.create({ line: { minHeight: touch - 6 } });
