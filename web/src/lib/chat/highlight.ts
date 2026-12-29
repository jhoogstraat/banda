// Code as colored spans, for the web and the phone. 180 KB with highlight.js: the web loads it with the first code shown.
import { common, createLowlight } from 'lowlight';

const lowlight = createLowlight(common);

export type Kind = 'keyword' | 'string' | 'number' | 'comment' | 'title' | 'type' | 'attr';
export type Span = { text: string; kind?: Kind };

// highlight.js' classes, down to seven colors.
const classes: Record<Kind, string> = {
	keyword: 'keyword selector-tag name tag deletion',
	string: 'string regexp addition',
	number: 'number literal symbol bullet',
	comment: 'comment quote meta',
	title: 'title section function',
	type: 'type built_in class',
	attr: 'attr attribute property variable template-variable selector-class selector-id'
};
const kinds = Object.fromEntries(Object.entries(classes).flatMap(([kind, names]) => names.split(' ').map((n) => [n, kind as Kind])));

const aliases: Record<string, string> = {
	svelte: 'xml', vue: 'xml', tsx: 'typescript', mts: 'typescript', cts: 'typescript', mjs: 'javascript', cjs: 'javascript',
	jsonc: 'json', toml: 'ini', console: 'bash', shell: 'bash', mod: 'go', h: 'c', hpp: 'cpp', patch: 'diff'
};
/** The language highlight.js knows for a file name or a fence's word, or ''. */
function languageOf(name: string) {
	const ext = name.toLowerCase().split(/[/.]/).at(-1)!;
	const lang = aliases[ext] ?? ext;
	return lowlight.registered(lang) ? lang : '';
}

type Node = { type: string; value?: string; children?: Node[]; properties?: { className?: string[] } };

/** The lines of a piece of code; `name` is its file name or its fence's word. Plain for an unknown language or a very long text. */
export function highlight(code: string, name: string): Span[][] {
	const lines: Span[][] = [[]];
	const walk = (n: Node, kind?: Kind) => {
		if (n.type === 'text')
			return n.value!.split('\n').forEach((text, i) => {
				if (i) lines.push([]);
				if (text) lines.at(-1)!.push({ text, kind });
			});
		const own = n.properties?.className?.map((c) => kinds[c.replace(/^hljs-/, '')]).find(Boolean) ?? kind;
		n.children?.forEach((c) => walk(c, own));
	};
	const lang = code.length > 100_000 ? '' : languageOf(name);
	walk(lang ? (lowlight.highlight(lang, code) as Node) : { type: 'text', value: code });
	return lines;
}
