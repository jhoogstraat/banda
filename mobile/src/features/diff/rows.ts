import type { Overlap } from '@web/gen/banda/v1/banda_pb.js';
// By path: node runs the check of this file and doesn't know @web.
import { notesOf, sharedWith, startsOpen, type DiffFile, type Note } from '../../../../web/src/lib/diff.ts';

export type Row =
	| { type: 'file'; key: string; file: DiffFile; open: boolean; notes: number; shared: string[] }
	| { type: 'line'; key: string; file: DiffFile; i: number }
	| { type: 'note'; key: string; file: DiffFile; note: Note };

/** The diff as one flat list: each file's header, and under it, unless it is folded, its lines with their comments. */
export const diffRows = (files: DiffFile[], folds: Record<string, boolean>, notes: Note[], overlaps: Overlap[]) =>
	files.flatMap((file): Row[] => {
		const at = notesOf(file, notes);
		const open = folds[file.path] ?? startsOpen(file);
		const head: Row = { type: 'file', key: file.path, file, open, notes: [...at.values()].flat().length, shared: sharedWith(file.path, overlaps) };
		if (!open) return [head];
		return [
			head,
			...file.lines.flatMap((_, i): Row[] => [
				{ type: 'line', key: `${file.path}:${i}`, file, i },
				...(at.get(i) ?? []).map((note, n): Row => ({ type: 'note', key: `${file.path}:${i}:${n}`, file, note }))
			])
		];
	});
