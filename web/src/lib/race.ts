// The tries of a race side by side: what tells them apart, what differs and what a judge gets to read. Shared with the
// mobile app.
import type { DiffFile } from './diff';
import type { Client } from '@connectrpc/connect';
import type { RaceEntry, Thread, ThreadService } from './gen/banda/v1/banda_pb.js';
import { shortModel } from './options.ts';
import type { keepOpen } from './stream';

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

/** After these events a try reads differently beside the others: it is loaded again. */
const changing = new Set<string | undefined>(['agentText', 'turnEnded', 'diffChanged', 'statusChanged', 'agentSettings', 'forkNote']);

type Watching = {
	api: Pick<Client<typeof ThreadService>, 'watchThread' | 'raceCompare'>;
	open: typeof keepOpen;
	/** A try changed: how it is now. */
	changed: (entry: RaceEntry) => void;
	/** The replies being written, by thread; '' once one is an event. A burst of words, in any of them, is one call. */
	writing: (replies: Record<string, string>) => void;
};

/** Keeps the tries `ids` live, by one watch each, until the returned function runs. */
export function watchTries(ids: string[], { api, open, changed, writing }: Watching) {
	const ctrl = new AbortController();
	const timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
	let replies: Record<string, string> = {};
	const write = (id: string, text: string) => {
		replies = { ...replies, [id]: text };
		timers.write ??= setTimeout(() => {
			timers.write = undefined;
			writing(replies);
		}, 50);
	};
	const reload = async (id: string) => {
		try {
			const [entry] = (await api.raceCompare({ threadIds: [id] }, { signal: ctrl.signal })).entries;
			if (entry && !ctrl.signal.aborted) changed(entry);
		} catch {} // the next change asks again
	};
	for (const id of ids) {
		let seq = 0n;
		open(ctrl.signal, async (signal) => {
			write(id, ''); // deltas aren't replayed: drop a half-written reply
			for await (const { event } of api.watchThread({ threadId: id, afterSeq: seq, tail: 1 }, { signal })) {
				if (!event) continue;
				if (event.seq) seq = event.seq;
				if (event.kind.case === 'agentTextDelta') write(id, replies[id] + event.kind.value.text);
				if (event.kind.case === 'agentText') write(id, '');
				if (!changing.has(event.kind.case)) continue;
				clearTimeout(timers[id]);
				timers[id] = setTimeout(() => reload(id), 250);
			}
		});
	}
	return () => {
		ctrl.abort();
		Object.values(timers).forEach(clearTimeout);
	};
}

// A try is told apart by its model and effort; the same settings get a number.
export function tryLabels(entries: RaceEntry[]) {
	const plain = entries.map((e) => `${shortModel(e.thread!.model)} · ${e.thread!.effort}`);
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
