import type { Overlap, ReviewComment } from './gen/banda/v1/banda_pb.js';
import { titleOf } from './projects.ts';

// A diff line numbered in the base (`old`) and the branch (`new`) version of its file.
// Hunk headers and "\ No newline" lines have neither.
export type Line = { text: string; old?: number; new?: number };
export type DiffFile = { path: string; lines: Line[]; add: number; del: number };
export type Comment = Omit<ReviewComment, '$typeName' | '$unknown'>;

export function parseDiff(diff: string): DiffFile[] {
	return diff
		.split(/^(?=diff --git )/m)
		.filter(Boolean)
		.map((chunk) => {
			const raw = chunk.replace(/\n$/, '').split('\n');
			const hunk = raw.findIndex((l) => l.startsWith('@@'));
			let [o, n, add, del] = [0, 0, 0, 0];
			// Without hunks (binary, mode change) show the header lines instead.
			const lines = raw.slice(hunk < 0 ? 1 : hunk).map((text): Line => {
				const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text);
				if (h) [o, n] = [+h[1], +h[2]];
				if (h || hunk < 0 || text[0] === '\\') return { text };
				if (text[0] === '+') return add++, { text, new: n++ };
				if (text[0] === '-') return del++, { text, old: o++ };
				return { text, old: o++, new: n++ };
			});
			return { path: /^diff --git a\/.* b\/(.*)$/.exec(raw[0])?.[1] ?? raw[0], lines, add, del };
		});
}

// The diff lines from..to as a comment's location: numbered in the branch's file, or in the base's if all were removed.
export function locate(lines: Line[], from: number, to: number) {
	const sel = lines.slice(from, to + 1);
	let nums = sel.flatMap((l) => l.new ?? []);
	const old = !nums.length;
	if (old) nums = sel.flatMap((l) => l.old ?? []);
	return { startLine: nums[0], endLine: nums.at(-1)!, old, code: sel.map((l) => l.text).join('\n') };
}

/** The lines two touches of one file span, without the hunk headers at the ends, which have no line number. */
export function range(lines: Line[], a: number, b: number): { from: number; to: number } | undefined {
	let [from, to] = [Math.min(a, b), Math.max(a, b)];
	const numbered = (l: Line) => l.new !== undefined || l.old !== undefined;
	while (from <= to && !numbered(lines[from])) from++;
	while (to >= from && !numbered(lines[to])) to--;
	return from <= to ? { from, to } : undefined;
}

// Whether a comment ends at this line and the line still reads as it did when commented.
export const endsAt = (c: Comment, l: Line) =>
	(c.old ? l.new === undefined && l.old : l.new) === c.endLine && c.code.slice(c.code.lastIndexOf('\n') + 1) === l.text;

export const where = (c: Comment) =>
	`${c.path}:${c.startLine}${c.endLine !== c.startLine ? `–${c.endLine}` : ''}${c.old ? ' (base)' : ''}`;

export const tone = (l: string) =>
	l.startsWith('@@')
		? 'bg-info/10 text-info-foreground'
		: l[0] === '+'
			? 'bg-diff-add/15 text-diff-add-foreground'
			: l[0] === '-'
				? 'bg-diff-del/15 text-diff-del-foreground'
				: 'text-muted-foreground';

/** Longer files start folded. */
const BIG = 400;
export const startsOpen = (f: DiffFile) => f.lines.length <= BIG;

const CUT = /\n… (diff truncated at [^\n]+)\n?$/;

/** What a thread's `diff` holds (cmd/runner/push.go): its files and whether it was cut, or the sentence git failed with. */
export function readDiff(diff: string): { files: DiffFile[]; cut: string; error: string } {
	if (diff && !diff.startsWith('diff --git ')) return { files: [], cut: '', error: diff.trim() };
	return { files: parseDiff(diff.replace(CUT, '\n')), cut: CUT.exec(diff)?.[1] ?? '', error: '' };
}

/** A comment as the diff shows it: `by` posted it, or it is the pending review's `index`th. */
export type Note = { c: Comment; by?: string; index?: number };
/** The comments whose lines still read as they did, by the index of the line they end at. */
export function notesOf(file: DiffFile, notes: Note[]) {
	const at = new Map<number, Note[]>();
	for (const n of notes) {
		const i = n.c.path === file.path ? file.lines.findIndex((l) => endsAt(n.c, l)) : -1;
		if (i >= 0) at.set(i, [...(at.get(i) ?? []), n]);
	}
	return at;
}

/** What the threads that also change a file are called. */
export const sharedWith = (path: string, overlaps: Overlap[]) => overlaps.filter((o) => o.paths.includes(path)).map(titleOf);
