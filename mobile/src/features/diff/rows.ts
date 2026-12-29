import type { Overlap } from '@web/gen/banda/v1/banda_pb.js';
// By path: node runs the check of this file and doesn't know @web.
import { endsAt, parseDiff, type Comment, type DiffFile, type Line } from '../../../../web/src/lib/diff.ts';

/** A comment as the diff shows it: `by` posted it, or it is the pending review's `index`th. */
export type Note = { c: Comment; by?: string; index?: number };
export type Row =
	| { type: 'file'; key: string; file: DiffFile; open: boolean; notes: number; shared: string[] }
	| { type: 'line'; key: string; file: DiffFile; i: number; line: Line }
	| { type: 'note'; key: string; file: DiffFile; note: Note };

/** Longer files start folded, as on the web. */
const BIG = 400;
export const startsOpen = (f: DiffFile) => f.lines.length <= BIG;

const CUT = /\n… (diff truncated at [^\n]+)\n?$/;

/** What a thread's `diff` holds: its files and whether it was cut, or the sentence git failed with. */
export function readDiff(diff: string): { files: DiffFile[]; cut: string; error: string } {
	if (diff && !diff.startsWith('diff --git ')) return { files: [], cut: '', error: diff.trim() };
	return { files: parseDiff(diff.replace(CUT, '\n')), cut: CUT.exec(diff)?.[1] ?? '', error: '' };
}

/** The diff as one flat list: each file's header, and under it, unless it is folded, its lines with their comments. */
export function diffRows(files: DiffFile[], folds: Record<string, boolean>, notes: Note[], overlaps: Overlap[]): Row[] {
	const rows: Row[] = [];
	for (const file of files) {
		const mine = notes.filter((n) => n.c.path === file.path);
		const at = new Map<number, Note[]>();
		for (const n of mine) {
			const i = file.lines.findIndex((l) => endsAt(n.c, l));
			if (i >= 0) at.set(i, [...(at.get(i) ?? []), n]);
		}
		const open = folds[file.path] ?? startsOpen(file);
		const shared = overlaps.filter((o) => o.paths.includes(file.path)).map((o) => o.title || 'Untitled thread');
		rows.push({ type: 'file', key: file.path, file, open, notes: [...at.values()].flat().length, shared });
		if (!open) continue;
		file.lines.forEach((line, i) => {
			rows.push({ type: 'line', key: `${file.path}:${i}`, file, i, line });
			at.get(i)?.forEach((note, n) => rows.push({ type: 'note', key: `${file.path}:${i}:${n}`, file, note }));
		});
	}
	return rows;
}

/** The lines two touches of one file span, without the hunk headers at the ends, which have no line number. */
export function range(lines: Line[], a: number, b: number): { from: number; to: number } | undefined {
	let [from, to] = [Math.min(a, b), Math.max(a, b)];
	const numbered = (l: Line) => l.new !== undefined || l.old !== undefined;
	while (from <= to && !numbered(lines[from])) from++;
	while (to >= from && !numbered(lines[to])) to--;
	return from <= to ? { from, to } : undefined;
}
