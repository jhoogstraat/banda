// Run: node src/lib/chat/markdown.check.ts
import assert from 'node:assert/strict';
import { nest, plain, reader, safeLink, type Token } from './markdown.ts';

// A tree as text: tag(children), for comparing.
const show = (tokens: Token[]): string =>
	nest(tokens)
		.map((t) => {
			const name = t.type === 'element' ? t.tag : t.type === 'alert' ? `alert:${t.kind}` : t.type;
			if (t.type === 'image') return `image[${t.href}|${t.text}]`;
			if (t.type === 'link') return `link[${t.href}](${show((t.tokens ?? []) as Token[])})`;
			if (t.type === 'note' || t.type === 'noteRef') return `${t.type}:${t.label}`;
			if ('tokens' in t && t.tokens) return `${name}(${show(t.tokens as Token[])})`;
			return name === 'text' ? plain((t as { text: string }).text) : name;
		})
		.join('');
const md = (text: string, live = false) => show(reader()(text, live));

assert.equal(md('a **b** &amp; c'), 'paragraph(a strong(b) & c)');
assert.equal(plain('&mdash; &copy; &rarr; &#8594; &nosuch;'), '— © → → &nosuch;');
assert.equal(md('<b onclick="x()">bold</b> x'), 'paragraph(b(bold) x)');
assert.equal(md('<details><summary>More</summary>\n\nhidden **bold**\n\n</details>\n\nafter'), 'details(summary(More)paragraph(hidden strong(bold)))paragraph(after)');
assert.equal(md('<script>alert(1)</script>\n\n<iframe src="https://x.test"></iframe>\n\n<!-- no -->'), '');
assert.equal(md('<img src="https://x.test/a.png?d=1&amp;e" alt="A">'), 'image[https://x.test/a.png?d=1&e|A]');
assert.equal(md('<a href=javascript:x()>y</a>'), 'paragraph(link[javascript:x()](y))'); // safeLink refuses it
assert.equal(md('a</b> b'), 'paragraph(a b)'); // a stray close tag
assert.equal(md('> [!WARNING]\n> Careful'), 'alert:warning(paragraph(Careful))');
assert.equal(md('See[^a].\n\n[^a]: Here\n\nend'), 'paragraph(SeenoteRef:a.)paragraph(end)note:a'); // notes go last

// Half-written text.
assert.equal(md('so **bol', true), 'paragraph(so strong(bol))');
assert.equal(md('so **', true), 'paragraph(so )');
assert.equal(md('see [the docs](https://exa', true), 'paragraph(see the docs)');
assert.equal(md('```\na ** b', true), 'code');

const read = reader();
const first = read('one\n\ntwo');
const second = read('one\n\ntwo three');
assert.equal(second[0], first[0], 'an unchanged block stays the same object');
assert.notEqual(second[1], first[1]);

read('<details>\n\none', true);
assert.equal(show(read('<details>\n\none two\n\n</details>\n\nend')), 'details(paragraph(one two))paragraph(end)', 'an element grows with what is written into it');

// Whatever was written so far reads as if it was read whole.
const text = `# Title

A paragraph that
goes on, then a list:

- one
- two

  with a **paragraph**

    and more
- three

1. a

2. b

| a | b |
|---|---|
| 1 | 2 |

\`\`\`ts
const a = 1;

const b = 2;
\`\`\`
> quoted

Setext
------
<details><summary>More</summary>

hidden

</details>

[^a]: A note

The end\twith a tab.
`;
const bit = reader();
for (let i = 1; i <= text.length; i++) assert.equal(show(bit(text.slice(0, i), true)), md(text.slice(0, i), true), JSON.stringify(text.slice(Math.max(0, i - 40), i)));
const late = reader();
late('see [docs][1]\n\nb\n\nc', true);
const whole = 'see [docs][1]\n\nb\n\nc\n\n[1]: https://x.test/a';
late(whole, true);
assert.equal(show(late(whole)), md(whole), 'a link whose address comes last');
assert.ok(md(whole).includes('link'));
assert.equal(show(bit('other', true)), 'paragraph(other)', 'another text starts over');
for (const part of ['a\r\n\r\nb', 'a\r\n\r\nb\r\n\r\nc\r\n\r\nd']) assert.equal(show(bit(part, true)), md(part, true));

assert.deepEqual(safeLink('/t/1'), { url: '/t/1' });
assert.deepEqual(safeLink('https://x.test/a?b=1&amp;c=2'), { url: 'https://x.test/a?b=1&c=2', host: 'x.test' });
assert.equal(safeLink('//evil.test/x')?.host, 'evil.test');
assert.equal(safeLink('/\\evil.test/x')?.host, 'evil.test');
assert.equal(safeLink('https:evil.test/x')?.host, 'evil.test'); // over plain http a browser goes there
assert.equal(safeLink('ht\ttps:evil.test/x')?.host, 'evil.test');
for (const bad of ['javascript:alert(1)', 'java\nscript:alert(1)', ' JAVASCRIPT:x', '&#106;avascript:x', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd']) assert.equal(safeLink(bad), undefined, bad);
console.log('markdown ok');
