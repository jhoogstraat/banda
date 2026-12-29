import { StyleSheet, View, type ViewProps } from 'react-native';
import { space } from './theme';

type Props = ViewProps & { gap?: number; /** Takes the room that is left. */ fill?: boolean };

/** Things beside each other, in the middle of the row's height or at its `top`. */
export const Row = ({ gap = space.s, fill, top, wrap, style, ...props }: Props & { top?: boolean; wrap?: boolean }) => (
	<View {...props} style={[styles.row, { gap }, top && styles.top, wrap && styles.wrap, fill && styles.fill, style]} />
);

/** Things under each other. */
export const Column = ({ gap = space.s, fill, style, ...props }: Props) => <View {...props} style={[{ gap }, fill && styles.fill, style]} />;

const styles = StyleSheet.create({
	row: { flexDirection: 'row', alignItems: 'center' },
	top: { alignItems: 'flex-start' },
	wrap: { flexWrap: 'wrap' },
	fill: { flex: 1 }
});
