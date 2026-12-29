// Agent text (and the forge's) as tokens to render, for the web and the phone. The text is untrusted: what comes out
// holds no HTML, only the tags below without their attributes, and links only through safeLink.
import { Marked, type Token as MarkedToken, type Tokens } from 'marked';

export type { Tokens };
export type Token =
	| MarkedToken
	| { type: 'element'; raw: string; tag: string; tokens: Token[] }
	| { type: 'alert'; raw: string; kind: string; tokens: Token[] }
	| { type: 'note'; raw: string; label: string; tokens: Token[] }
	| { type: 'noteRef'; raw: string; label: string };

const marked = new Marked({
	gfm: true,
	extensions: [
		{
			name: 'note',
			level: 'block',
			start: (s) => s.match(/^\[\^/m)?.index,
			tokenizer(s) {
				const m = /^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?![ \t]*\n|\[\^)[^\n]+)*)(?:\n+|$)/.exec(s);
				if (m) return { type: 'note', raw: m[0], label: m[1], tokens: this.lexer.blockTokens(m[2], []) };
			}
		},
		{
			name: 'noteRef',
			level: 'inline',
			start: (s) => s.indexOf('[^'),
			tokenizer(s) {
				const m = /^\[\^([^\]\s]+)\]/.exec(s);
				if (m) return { type: 'noteRef', raw: m[0], label: m[1] };
			}
		}
	]
});

// The ones people and agents write; the others show as typed, as React Native has nothing that knows them all.
const entities = Object.fromEntries(
	`amp & lt < gt > quot " apos ' nbsp \u00a0 ndash – mdash — hellip … middot · bull • copy © reg ® trade ™ deg ° plusmn ± times × divide ÷ frac12 ½ ne ≠ le ≤ ge ≥ asymp ≈ infin ∞ larr ← uarr ↑ rarr → darr ↓ harr ↔ lsquo ‘ rsquo ’ ldquo “ rdquo ” laquo « raquo » euro € pound £ sect § check ✓`
		.split(' ')
		.flatMap((name, i, all) => (i % 2 ? [] : [[name, all[i + 1]]]))
);
/** Text with its HTML entities as characters. */
export const plain = (s: string) =>
	s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
		if (name) return entities[name] ?? all;
		const code = dec ? Number(dec) : parseInt(hex, 16);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
	});

/** Closes what the end of a text still being written leaves open, so half a word of bold doesn't show its stars. */
function finish(text: string) {
	if ((text.match(/^ {0,3}```/gm)?.length ?? 0) % 2) return text;
	const at = text.lastIndexOf('\n\n') + 1;
	let end = text.slice(at).replace(/!?\[([^\]\n]*)(?:\]\([^)\n]*)?$/, '$1');
	if ((end.match(/`/g)?.length ?? 0) % 2) end += '`';
	for (const mark of ['**', '~~']) {
		if ((end.split(mark).length - 1) % 2 === 0) continue;
		end = end.endsWith(mark) ? end.slice(0, -2) : end + mark;
	}
	return text.slice(0, at) + end;
}

/**
 * Reads a text into its blocks, over and over while it is `live`, still being written: then only from its second to last
 * block on, as what is before that can't change anymore (but for a link's address given later, which the finished text
 * gets right, in blocks that are all new). Blocks that didn't change stay the same objects.
 */
export function reader() {
	let read = '';
	let done: MarkedToken[] = [];
	let was: Token[] = [];
	return (text: string, live = false): Token[] => {
		if (!live || !text.startsWith(read)) [read, done] = ['', []];
		const rest = text.slice(read.length);
		const tail = marked.lexer(live ? finish(rest) : rest);
		const all = [...done, ...tail] as Token[];
		const last = tail.findLastIndex((t) => t.type !== 'space');
		const settled = tail.slice(0, Math.max(0, tail.findLastIndex((t, i) => i < last && t.type !== 'space')));
		const raw = settled.map((t) => t.raw).join('');
		// marked reads a tab or \r as something else, so a block's own text may not be the text's.
		if (settled.length && rest.startsWith(raw)) {
			read += raw;
			done = [...done, ...settled];
		}
		const blocks = [...nest(all.filter((t) => t.type !== 'note')), ...all.filter((t) => t.type === 'note')];
		const same = live || !Object.keys(tail.links).length;
		return (was = blocks.map((t, i) => (same && was[i]?.type === t.type && was[i].raw === t.raw ? was[i] : t)));
	};
}

const tags = new Set('b i em strong s del ins sub sup kbd mark small q p div center blockquote details summary ul ol li h1 h2 h3 h4 h5 h6 table thead tbody tr th td pre code hr br'.split(' '));
const attribute = (tag: string, name: string) => plain(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined) ?? '');

/** Tokens with inline HTML as nested elements, `<img>` and `<a>` as Markdown's own, and GitHub's alerts. A renderer calls it on every token's children. */
export function nest(tokens: MarkedToken[] | Token[] = []): Token[] {
	const open = [{ tag: '', raw: '', tokens: [] as Token[] }];
	// An element's `raw` is all it holds: it says whether the element is still the same.
	const add = (t: Token) => {
		open.at(-1)!.tokens.push(t);
		for (const e of open) e.raw += t.raw;
	};
	for (const t of tokens as Token[]) {
		const alert = t.type === 'blockquote' && /^\s*\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i.exec(t.text);
		if (alert) add({ type: 'alert', raw: t.raw, kind: alert[1].toLowerCase(), tokens: marked.lexer(t.text.slice(alert[0].length)) as Token[] });
		if (alert || t.type === 'space') continue;
		if (t.type !== 'html') {
			add(t);
			continue;
		}
		for (const raw of t.raw.replace(/<(script|style)\b[\s\S]*?(?:<\/\1>|$)/gi, '').split(/(<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^>]*>)/i)) {
			const [, close, name] = /^<(\/?)([a-z][a-z\d]*)/i.exec(raw) ?? [];
			const tag = name?.toLowerCase();
			if (!tag) {
				if (raw.trim() && !raw.startsWith('<!--')) add({ type: 'text', raw, text: raw });
			} else if (close) {
				const at = open.findLastIndex((e) => e.tag === tag);
				if (at > 0) open.length = at;
			} else if (tag === 'img') {
				add({ type: 'image', raw, href: attribute(raw, 'src'), title: null, text: attribute(raw, 'alt') });
			} else if (tag === 'a' || tags.has(tag)) {
				const e = { ...(tag === 'a' ? { type: 'link', href: attribute(raw, 'href'), title: null, text: '' } : { type: 'element' }), raw, tag, tokens: [] as Token[] };
				add(e as Token);
				if (tag !== 'br' && tag !== 'hr') open.push(e);
			}
		}
	}
	return open[0].tokens;
}

const here = 'https://this.invalid';
/** Where a link or picture leads: `url` to use as it is written, `host` if it is another site. Undefined if it isn't one to follow (javascript:, data:). */
export function safeLink(href: string): { url: string; host?: string } | undefined {
	// Read as a browser does, which skips control characters. With a scheme it is never relative: over plain http,
	// https:evil.com is another site.
	const url = plain(href).replace(/[\0-\x1f]/g, '').trim();
	const base = /^[a-z][a-z\d+.-]*:/i.test(url) ? undefined : here;
	if (!URL.canParse(url, base)) return undefined;
	const to = new URL(url, base);
	if (to.origin === here) return { url };
	if (to.protocol === 'mailto:') return { url: to.href, host: to.pathname };
	if (to.protocol === 'https:' || to.protocol === 'http:') return { url: to.href, host: to.host };
}
