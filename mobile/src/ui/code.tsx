import { memo, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text as Native, View, type ColorValue } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { common, createLowlight } from 'lowlight';
import { prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import { IconButton } from './button';
import { haptic } from './haptics';
import { Text } from './text';
import { color, radius, space, syntax, type } from './theme';

// The common languages of highlight.js; what they mark is mapped to seven colors (theme.ts, syntax).
const lowlight = createLowlight(common);
const kinds: Record<string, string> = {
	keyword: 'keyword', built_in: 'type', type: 'type', class: 'type', literal: 'number', number: 'number', symbol: 'number', string: 'string', regexp: 'string', addition: 'string',
	comment: 'comment', quote: 'comment', meta: 'comment', title: 'title', section: 'title', function: 'title', name: 'keyword', 'selector-tag': 'keyword', 'selector-class': 'attr',
	'selector-id': 'attr', attr: 'attr', attribute: 'attr', property: 'attr', variable: 'attr', 'template-variable': 'attr', tag: 'keyword', deletion: 'keyword', bullet: 'number'
};

export type Span = { text: string; color?: ColorValue };
type Node = { type: string; value?: string; children?: Node[]; properties?: { className?: string[] } };

/** The language highlight.js knows for a file name or a fence's word, or ''. */
export function languageOf(name: string) {
	const ext = name.toLowerCase().split('/').pop()!.split('.').pop()!;
	const known: Record<string, string> = { svelte: 'xml', vue: 'xml', html: 'xml', tsx: 'typescript', jsx: 'javascript', mts: 'typescript', cts: 'typescript', mjs: 'javascript', cjs: 'javascript', jsonc: 'json', toml: 'ini', zsh: 'bash', console: 'bash', mod: 'go', h: 'c', hpp: 'cpp' };
	const lang = known[ext] ?? ext;
	return lowlight.registered(lang) ? lang : '';
}

/** Highlights code into lines of colored spans. Plain for an unknown language or a very long text. */
export function highlight(code: string, lang: string): Span[][] {
	const lines: Span[][] = [[]];
	const add = (text: string, c?: ColorValue) =>
		text.split('\n').forEach((part, i) => {
			if (i) lines.push([]);
			if (part) lines[lines.length - 1].push({ text: part, color: c });
		});
	if (!lang || code.length > 100_000) add(code);
	else {
		const walk = (n: Node, c?: ColorValue) => {
			if (n.type === 'text') return add(n.value ?? '', c);
			const kind = n.properties?.className?.map((x) => kinds[x.replace(/^hljs-/, '')]).find(Boolean);
			const own = kind ? syntax[kind] : c;
			n.children?.forEach((x) => walk(x, own));
		};
		walk(lowlight.highlight(lang, code) as Node);
	}
	return lines;
}

/** A line of highlighted code, inside a Text. */
export const spans = (line: Span[]) =>
	line.map((s, i) => (
		<Native key={i} style={s.color ? { color: s.color } : undefined}>
			{s.text}
		</Native>
	));

/** Copies a text and says so with a tick. */
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const t = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(t);
	}, [copied]);
	return (
		<IconButton
			icon={copied ? 'checkmark' : 'doc.on.doc'}
			label={copied ? 'Copied' : label}
			size={14}
			tone="muted"
			onPress={() => {
				Clipboard.setStringAsync(text);
				haptic.pick();
				setCopied(true);
			}}
		/>
	);
}

/** A block of code: scrolls sideways or wraps, as `wrap` says or else as set in Appearance. `copy`: a bar above it with the language and a copy button, instead of selecting it. `writing`: it still grows, so it gets its colors later. */
export const Code = memo(function Code({ code, lang = '', wrap, lines: max, copy, writing }: { code: string; lang?: string; wrap?: boolean; lines?: number; copy?: boolean; writing?: boolean }) {
	const wraps = useStore(prefs, (p) => p.wrap);
	const lines = useMemo(() => highlight(code.replace(/\n$/, ''), writing ? '' : languageOf(lang)), [code, lang, writing]);
	const text = (
		<Native selectable={!copy} numberOfLines={max} maxFontSizeMultiplier={2} style={[type.code, { color: color.fg }]}>
			{lines.map((l, i) => (
				<Native key={i}>
					{i > 0 && '\n'}
					{spans(l)}
				</Native>
			))}
		</Native>
	);
	return (
		<View style={styles.block}>
			{copy && (
				<View style={styles.bar}>
					<Text kind="caption" tone="muted" numberOfLines={1} style={styles.lang}>
						{lang}
					</Text>
					<CopyButton text={code} label="Copy the code" />
				</View>
			)}
			{(wrap ?? wraps) ? <View style={[styles.pad, copy && styles.under]}>{text}</View> : <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.pad, copy && styles.under]}>{text}</ScrollView>}
		</View>
	);
});

const styles = StyleSheet.create({
	block: { backgroundColor: color.muted, borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden' },
	bar: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.m, paddingRight: 2 },
	lang: { flex: 1 },
	pad: { paddingHorizontal: space.m, paddingVertical: 10 },
	under: { paddingTop: 0 }
});
