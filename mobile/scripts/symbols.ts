// Fetches the Material Symbols (Rounded, Apache 2.0) that src/ui/symbols.ts names: `mise run mobile-symbols`.
// Compose and the native header take the drawable (assets/symbols/*.xml), React Native draws its path, and the tab bar
// only loads bitmaps, which macOS's own `sips` draws.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { symbols, tabSymbols } from '../src/ui/symbols.ts';

const from = 'https://raw.githubusercontent.com/google/material-design-icons/master/symbols/android';
const root = new URL('..', import.meta.url);
const drawings = [...new Set(Object.values(symbols))].sort();

const all = await Promise.all(
	drawings.map(async (drawing) => {
		const name = drawing.replace('!', '');
		const res = await fetch(`${from}/${name}/materialsymbolsrounded/${name}${drawing.endsWith('!') ? '_fill1' : ''}_24px.xml`);
		if (!res.ok) throw new Error(`${name}: ${res.status}`);
		const xml = await res.text();
		const paths = [...xml.matchAll(/pathData="([^"]+)"/g)].map((m) => m[1]);
		if (paths.length !== 1 || !xml.includes('viewportWidth="960"')) throw new Error(`${name} is not one path on 960`);
		return { file: drawing.replace('!', '_fill'), drawing, xml, path: paths[0] };
	})
);
rmSync(new URL('assets/symbols', root), { recursive: true, force: true });
mkdirSync(new URL('assets/symbols', root), { recursive: true });
for (const { file, xml } of all) writeFileSync(new URL(`assets/symbols/${file}.xml`, root), xml);
const tabs = tabSymbols.map((name) => all.find((a) => a.drawing === symbols[name])!);
for (const { file, path } of tabs) {
	for (const [density, size] of [['', 24], ['@2x', 48], ['@3x', 72], ['@4x', 96]] as const) {
		const at = (type: string) => fileURLToPath(new URL(`assets/symbols/${file}${density}.${type}`, root));
		writeFileSync(at('svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 960 960"><path fill="#fff" d="${path}"/></svg>`);
		execFileSync('sips', ['-s', 'format', 'png', at('svg'), '--out', at('png')], { stdio: 'ignore' });
		rmSync(at('svg'));
	}
}
writeFileSync(
	new URL('src/ui/drawings.android.ts', root),
	`// Written by scripts/symbols.ts from symbols.ts: don't edit.
import type { ImageSourcePropType } from 'react-native';
import type { symbols, tabSymbols } from './symbols.ts';

type Drawing = (typeof symbols)[keyof typeof symbols];

/** For Compose and the native header. */
export const drawables: Record<Drawing, ImageSourcePropType> = {
${all.map((a) => `\t'${a.drawing}': require('../../assets/symbols/${a.file}.xml')`).join(',\n')}
};

/** For the tab bar. */
export const bitmaps: Record<(typeof symbols)[(typeof tabSymbols)[number]], ImageSourcePropType> = {
${tabs.map((a) => `\t'${a.drawing}': require('../../assets/symbols/${a.file}.png')`).join(',\n')}
};

/** For React Native: a path in a box of 960. */
export const paths: Record<Drawing, string> = {
${all.map((a) => `\t'${a.drawing}': '${a.path}'`).join(',\n')}
};
`
);
console.log(`${all.length} symbols`);
