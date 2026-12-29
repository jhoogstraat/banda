import { lexer, type Token } from 'marked';

/** Markdown as its blocks. */
export const blocksOf = (text: string) => lexer(text, { gfm: true }).filter((t) => t.type !== 'space');

/**
 * Reads a text that is being written: each time only from its second to last block on, since what is before that can't
 * change anymore (but for a link's address given later, which the finished text gets right).
 */
export function growing() {
	let read = '';
	let done: Token[] = [];
	return (text: string) => {
		if (!text.startsWith(read)) [read, done] = ['', []];
		const tail = lexer(text.slice(read.length), { gfm: true });
		const blocks = [...done, ...tail.filter((t) => t.type !== 'space')];
		const last = tail.findLastIndex((t) => t.type !== 'space');
		const settled = tail.slice(0, Math.max(0, tail.findLastIndex((t, i) => i < last && t.type !== 'space')));
		const raw = settled.map((t) => t.raw).join('');
		// marked reads a tab or \r as something else, so a block's own text may not be the text's.
		if (settled.length && text.startsWith(raw, read.length)) {
			read += raw;
			done = [...done, ...settled.filter((t) => t.type !== 'space')];
		}
		return blocks;
	};
}
