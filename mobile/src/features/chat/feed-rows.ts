import type { Row } from '@/state/chat-view';

/** A row of the feed. `live`: the text the agent is writing, always the last one. */
export type FeedRow = { id: string; row: Row; live?: boolean };
/** The feed as it was shown, for the next one to keep what didn't change. */
export type Feed = { rows: Row[]; streaming: string; settled: FeedRow[]; list: FeedRow[]; texts: number; lent: Map<number, string> };

export const emptyFeed: Feed = { rows: [], streaming: '', settled: [], list: [], texts: 0, lent: new Map() };

/**
 * The rows with the streamed text after them. When that text is done, it arrives as a row: that row takes over the
 * streamed one's id, so on screen it stays the same view instead of one that goes and one that comes.
 */
export function feedOf(was: Feed, rows: Row[], streaming: string): Feed {
	if (rows === was.rows && streaming === was.streaming) return was;
	let { settled, texts, lent } = was;
	if (rows !== was.rows) {
		if (was.streaming) {
			const last = was.rows.at(-1)?.key;
			const done = rows.slice(rows.findIndex((r) => r.key === last) + 1).find((r) => r.item.kind === 'text');
			if (done) {
				lent = new Map(lent).set(done.key, `text-${texts}`);
				texts++;
			}
		}
		const old = new Map(settled.map((f) => [f.row.key, f]));
		settled = rows.map((row) => {
			const f = old.get(row.key);
			return f?.row === row ? f : { id: lent.get(row.key) ?? String(row.key), row };
		});
	}
	const live: FeedRow[] = streaming ? [{ id: `text-${texts}`, live: true, row: { key: 0, item: { key: 0, kind: 'text', text: streaming }, rev: '' } }] : [];
	return { rows, streaming, settled, list: [...settled, ...live], texts, lent };
}
