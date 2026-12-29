// The tries of a race side by side: what tells them apart, what differs and what a judge gets to read. Shared with the
// mobile app.
import type { DiffFile } from './diff';
import type { Event, RaceEntry, Thread } from './gen/banda/v1/banda_pb.js';

export const seconds = (ms: bigint) => {
	const s = Math.round(Number(ms) / 1000);
	return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/** Threads that were started together, in the order given. */
export function races(threads: Thread[]) {
	const by = new Map<string, Thread[]>();
	for (const t of threads) by.set(t.raceId, [...(by.get(t.raceId) ?? []), t]);
	return [...by.values()];
}

/** After this event a try reads differently beside the others: it has to be loaded again. */
export const changesTry = (kind: Event['kind']) =>
	kind.case === 'agentText' || kind.case === 'turnEnded' || kind.case === 'diffChanged' || kind.case === 'statusChanged' || kind.case === 'agentSettings' || kind.case === 'forkNote';

// A try is told apart by its model and effort; the same settings get a number.
export function tryLabels(entries: RaceEntry[]) {
	const plain = entries.map((e) => `${e.thread!.model.replace(/^claude-/, '')} · ${e.thread!.effort}`);
	return plain.map((l, i) => (plain.filter((o) => o === l).length > 1 ? `${l} #${i + 1}` : l));
}

export const isPicked = (e: RaceEntry, entries: RaceEntry[]) => entries.length > 1 && !e.thread!.settled && entries.every((o) => o === e || o.thread!.settled);

export const diffStats = (files: DiffFile[]) => ({ files: files.length, add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0) });

// Every changed file, which tries changed it (`files`: each try's diff) and whether their changes are the same.
export function differences(files: DiffFile[][]) {
	const paths = [...new Set(files.flat().map((f) => f.path))];
	return paths.map((path) => {
		const per = files.map((fs) => fs.find((f) => f.path === path));
		const bodies = new Set(per.flatMap((f) => (f ? [f.lines.filter((l) => !l.text.startsWith('@@')).map((l) => l.text).join('\n')] : [])));
		const touched = per.filter(Boolean).length;
		return { path, per, kind: touched < files.length ? `Only in ${touched} of ${files.length}` : bodies.size > 1 ? 'Differs' : 'Same' };
	});
}

// The prompt of a sub-thread that reads every try's work and recommends one.
const MAX_DIFF = 30_000;
export function judgePrompt(entries: RaceEntry[], task: string) {
	const labels = tryLabels(entries);
	const tries = entries.map((e, i) => {
		const t = e.thread!;
		const diff = e.diff.length > MAX_DIFF ? `${e.diff.slice(0, MAX_DIFF)}\n… (cut)` : e.diff;
		return `## Try ${i + 1}: ${labels[i]} (Banda thread ${t.id})\n\n${e.turns} turns, $${e.costUsd.toFixed(2)}, ${seconds(e.durationMs)}.\n\n### Its last reply\n\n${e.reply || '(none)'}\n\n### Its diff\n\n~~~~~diff\n${diff || '(no changes)'}\n~~~~~`;
	});
	return `Judge the ${entries.length} tries of "${task}"\n\n${entries.length} agents each worked on the same task in a branch of their own. Their last replies and diffs follow. Don't change any files. Rank the tries from best to worst with a short reason each, then recommend one and say what the others did better that is worth carrying over.\n\n${tries.join('\n\n')}`;
}
