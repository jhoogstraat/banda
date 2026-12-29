import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { color, Fold, hairline, space, Text } from '@/ui';
import { useOpen } from './open';

/** One quiet line of the chat that opens: a tool call, a group of them, a setup step. */
export const Folded = ({ id, ...props }: ComponentProps<typeof Fold> & { id: string }) => <Fold {...props} id={`${useOpen().id}/${id}`} style={styles.body} />;

/** The words of a quiet line. */
export const Quiet = ({ text, strong, code, fill }: { text: string; strong?: boolean; code?: boolean; fill?: boolean }) => (
	<Text kind={code ? 'code' : 'sub'} tone={strong ? 'default' : 'muted'} weight={strong ? '500' : undefined} numberOfLines={1} fill={fill} shrink>
		{text}
	</Text>
);

const styles = StyleSheet.create({ body: { marginLeft: space.s, paddingLeft: space.m, borderLeftWidth: hairline, borderLeftColor: color.border, gap: space.xs, paddingBottom: space.s } });
