// Run with: node mobile/src/ui/lex.check.ts
import assert from 'node:assert/strict';
import { blocksOf, growing } from './lex.ts';

const text = `# Title

A paragraph that
goes on, then a list:

- one
- two

  with a paragraph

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
<div>
html
</div>

The end\twith a tab.
`;
// Whatever was written so far reads as if it was read whole.
const read = growing();
for (let i = 1; i <= text.length; i++) assert.deepEqual(read(text.slice(0, i)).map((t) => t.raw.trimEnd()), blocksOf(text.slice(0, i)).map((t) => t.raw.trimEnd()), JSON.stringify(text.slice(Math.max(0, i - 40), i)));
// Another text starts over.
assert.equal(read('other')[0].raw, 'other');
const crlf = growing();
for (const part of ['a\r\n\r\nb', 'a\r\n\r\nb\r\n\r\nc\r\n\r\nd']) assert.deepEqual(crlf(part).map((t) => t.raw.trim()), blocksOf(part).map((t) => t.raw.trim()));

if (process.argv[2] === 'time') {
	const long = text.repeat(100);
	for (const [name, lex] of [['whole', blocksOf], ['growing', growing()]] as const) {
		const t = performance.now();
		for (let i = 400; i <= long.length; i += 400) lex(long.slice(0, i));
		console.log(name, long.length, 'characters:', Math.round(performance.now() - t), 'ms');
	}
}
console.log('lex ok');
