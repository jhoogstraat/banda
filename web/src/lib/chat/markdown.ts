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

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Text with its HTML entities as characters. */
export const plain = (s: string) =>
	s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
		if (name) return entities[name.toLowerCase()] ?? all;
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

/** A text's blocks. `was` is what it gave before: blocks that didn't change stay the same objects. `live`: it is still being written. */
export function parse(text: string, live = false, was: Token[] = []): Token[] {
	const all = marked.lexer(live ? finish(text) : text) as Token[];
	const blocks = nest(all.filter((t) => t.type !== 'note'));
	return [...blocks, ...all.filter((t) => t.type === 'note')].map((t, i) => (was[i]?.type === t.type && was[i].raw === t.raw ? was[i] : t));
}

const tags = new Set('b i em strong s del ins sub sup kbd mark small q p div center blockquote details summary ul ol li h1 h2 h3 h4 h5 h6 table thead tbody tr th td pre code hr br'.split(' '));
const attribute = (tag: string, name: string) => plain(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined) ?? '');

/** Tokens with inline HTML as nested elements, `<img>` and `<a>` as Markdown's own, and GitHub's alerts. A renderer calls it on every token's children. */
export function nest(tokens: MarkedToken[] | Token[] = []): Token[] {
	const top = { tag: '', tokens: [] as Token[] };
	const open = [top];
	const add = (t: Token) => open.at(-1)!.tokens.push(t);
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
				const children: Token[] = [];
				add(tag === 'a' ? { type: 'link', raw, href: attribute(raw, 'href'), title: null, text: '', tokens: children as MarkedToken[] } : { type: 'element', raw, tag, tokens: children });
				if (tag !== 'br' && tag !== 'hr') open.push({ tag, tokens: children });
			}
		}
	}
	return top.tokens;
}

const here = 'https://this.invalid';
/** Where a link or picture leads: `url` to use as it is written, `host` if it is another site. Undefined if it isn't one to follow (javascript:, data:). */
export function safeLink(href: string): { url: string; host?: string } | undefined {
	const url = plain(href).trim();
	if (!URL.canParse(url, here)) return undefined;
	const to = new URL(url, here);
	if (to.origin === here) return { url };
	if (to.protocol === 'mailto:') return { url: to.href, host: to.pathname };
	if (to.protocol === 'https:' || to.protocol === 'http:') return { url: to.href, host: to.host };
}
