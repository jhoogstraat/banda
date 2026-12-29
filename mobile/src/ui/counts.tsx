import { Text } from './text';
import { color, type TextKind } from './theme';

/** "+17 −1", in the diff's colors. */
export const Counts = ({ add, del, kind = 'foot' }: { add: number; del: number; kind?: TextKind }) => (
	<Text kind={kind} maxFontSizeMultiplier={1.6} digits>
		{(add > 0 || !del) && <Text kind={kind} style={{ color: color.diffAddFg }}>+{add}</Text>}
		{add > 0 && del > 0 && ' '}
		{del > 0 && <Text kind={kind} style={{ color: color.diffDelFg }}>−{del}</Text>}
	</Text>
);
