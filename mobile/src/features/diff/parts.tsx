import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { DiffFile } from '@web/diff.ts';
import { usePeople } from '@/state/inbox';
import { useStore, type Store } from '@/state/store';
import { color, gutter as edge, hairline, Icon, IconButton, languageOf, radius, space, Text, touch, type } from '@/ui';
import { CodeLine, codeLines, useCodeSize, type Lines } from '@/ui/code-lines';
import type { Note, Row } from './rows';

/** The lines being picked for a comment, or shown after a jump. */
export type Marked = { path: string; from: number; to: number };
export const unmarked: Marked = { path: '', from: -1, to: -1 };

const known = new WeakMap<DiffFile, Lines>();
/** A file's lines without their +, - and space, highlighted as they are shown. */
export function linesOf(file: DiffFile): Lines {
	let lines = known.get(file);
	if (!lines) known.set(file, (lines = codeLines(file.lines.map((l) => ((l.new ?? l.old) === undefined ? '' : l.text.slice(1))), languageOf(file.path))));
	return lines;
}

const counts = (f: DiffFile) => `${f.add} added, ${f.del} removed`;

/** "+17 −1", in the diff's colors. */
export function Counts({ add, del }: { add: number; del: number }) {
	return (
		<Text kind="foot" maxFontSizeMultiplier={1.6} style={styles.counts}>
			{add > 0 && <Text kind="foot" style={{ color: color.diffAddFg }}>+{add}</Text>}
			{add > 0 && del > 0 && ' '}
			{del > 0 && <Text kind="foot" style={{ color: color.diffDelFg }}>−{del}</Text>}
		</Text>
	);
}

export const FileHeader = memo(function FileHeader({ file, open, notes, shared, onPress }: Omit<Extract<Row, { type: 'file' }>, 'type' | 'key'> & { onPress: (f: DiffFile) => void }) {
	const name = file.path.slice(file.path.lastIndexOf('/') + 1);
	const also = shared.length ? `Also changed in ${shared.join(', ')}` : '';
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ expanded: open }}
			accessibilityLabel={[file.path, counts(file), notes && `${notes} comment${notes > 1 ? 's' : ''}`, also].filter(Boolean).join(', ')}
			onPress={() => onPress(file)}
			style={({ pressed }) => [styles.file, pressed && { backgroundColor: color.pressed }]}
		>
			<Icon name={open ? 'chevron.down' : 'chevron.right'} size={12} tone="muted" weight="semibold" style={styles.chevron} />
			<View style={styles.path}>
				<Text kind="sub" numberOfLines={1} ellipsizeMode="head" maxFontSizeMultiplier={1.6}>
					<Text kind="sub" tone="muted">{file.path.slice(0, -name.length)}</Text>
					<Text kind="sub" weight="600">{name}</Text>
				</Text>
				{!!also && (
					<Text kind="caption" tone="warning" numberOfLines={1} maxFontSizeMultiplier={1.6}>
						{also}
					</Text>
				)}
			</View>
			{notes > 0 && <Icon name="text.bubble" size={13} tone="muted" />}
			<Counts add={file.add} del={file.del} />
		</Pressable>
	);
});

type LineProps = { file: DiffFile; i: number; wrap: boolean; gutter: number; marks: Store<Marked>; onPress: (f: DiffFile, i: number) => void };

export const LineRow = memo(function LineRow({ file, i, wrap, gutter, marks, onPress }: LineProps) {
	const { width, line: height, char } = useCodeSize();
	const marked = useStore(marks, (m) => m.path === file.path && i >= m.from && i <= m.to);
	const l = file.lines[i];
	const n = l.new ?? l.old;
	if (n === undefined)
		return (
			<View style={[styles.hunk, { minHeight: height, paddingLeft: gutter }, l.text.startsWith('@@') && { backgroundColor: color.infoSoft }]}>
				<Text kind="code" tone={l.text.startsWith('@@') ? 'info' : 'muted'} numberOfLines={1} maxFontSizeMultiplier={1.6}>
					{l.text}
				</Text>
			</View>
		);
	const added = l.old === undefined;
	const removed = l.new === undefined;
	const ink = added ? color.diffAddFg : removed ? color.diffDelFg : color.mutedFg;
	const lines = linesOf(file);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={`${added ? 'Added, line' : removed ? 'Removed, line' : 'Line'} ${n}: ${l.text.slice(1).trim() || 'empty'}`}
			accessibilityHint="Comments on this line. Hold and drag for several."
			onPress={() => onPress(file, i)}
			style={[styles.line, { minHeight: height }, added && { backgroundColor: color.diffAdd }, removed && { backgroundColor: color.diffDel }, marked && { backgroundColor: color.pressed }]}
		>
			<View style={[styles.bar, (added || removed) && { backgroundColor: ink }]} />
			<Text kind="code" maxFontSizeMultiplier={1.6} style={[styles.number, { width: gutter - BAR, color: ink }]}>
				{n}
				{added ? '+' : removed ? '−' : ' '}
			</Text>
			<CodeLine line={lines.at(i)} wrap={wrap} wide={wideOf(lines, char)} room={width - gutter} />
		</Pressable>
	);
});

const BAR = 3;
export const wideOf = (lines: Lines, char: number) => lines.columns * char + edge;
/** Room for the highest line number and its sign. */
export function gutterOf(files: DiffFile[], char: number) {
	const last = Math.max(0, ...files.map((f) => f.lines.findLast((l) => l.new !== undefined || l.old !== undefined)).map((l) => Math.max(l?.new ?? 0, l?.old ?? 0)));
	return BAR + (Math.max(2, String(last).length) + 1) * char + 2 * space.s;
}

export function NoteRow({ note, onEdit, onRemove }: { note: Note; onEdit: (index: number) => void; onRemove: (index: number) => void }) {
	const { name } = usePeople();
	const { index, by = '' } = note;
	return (
		<View style={styles.note}>
			<View style={styles.noteHead}>
				<Icon name="text.bubble" size={13} tone={index === undefined ? 'muted' : 'warning'} />
				<Text kind="foot" weight="600" tone={index === undefined ? 'default' : 'warning'} style={styles.path}>
					{index === undefined ? name(by) : 'Pending'}
				</Text>
				{index !== undefined && (
					<>
						<IconButton icon="pencil" label="Edit the comment" size={15} tone="muted" onPress={() => onEdit(index)} />
						<IconButton icon="xmark" label="Remove the comment" size={14} tone="muted" onPress={() => onRemove(index)} />
					</>
				)}
			</View>
			<Text kind="sub">{note.c.body}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	file: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: touch, paddingLeft: space.m, paddingRight: edge, paddingVertical: 6, backgroundColor: color.card, borderTopWidth: hairline, borderBottomWidth: hairline, borderColor: color.border },
	chevron: { width: 16, alignItems: 'center' },
	path: { flex: 1 },
	counts: { fontVariant: ['tabular-nums'] },
	hunk: { justifyContent: 'center', paddingRight: edge },
	line: { flexDirection: 'row' },
	bar: { width: BAR },
	number: { ...type.code, textAlign: 'right', paddingRight: space.s, fontVariant: ['tabular-nums'] },
	note: { marginHorizontal: space.m, marginVertical: space.s, padding: space.m, paddingTop: space.s, gap: 2, borderRadius: radius.m, borderCurve: 'continuous', borderWidth: hairline, borderColor: color.border, backgroundColor: color.card },
	noteHead: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 }
});
