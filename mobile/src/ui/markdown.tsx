import { memo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text as Native, View, type StyleProp, type TextStyle } from 'react-native';
import { Image } from 'expo-image';
import { nest, plain, reader, safeLink, type Token, type Tokens } from '@web/chat/markdown.ts';
import { openHref } from '@/state/links';
import { Code } from './code';
import { Fold } from './fold';
import { Icon } from './icon';
import { Column, Row } from './stack';
import { Tap } from './tap';
import { Text } from './text';
import { color, hairline, mono, radius, space, touch, type, type Tone } from './theme';

type How = {
	/** The text can't be selected where a long press opens a menu; its code blocks get a copy button instead. */
	fixed?: boolean;
	small?: boolean;
	/** The text's end, still being written. */
	writing?: boolean;
	muted?: boolean;
};

/** Words in a line, by the token or the HTML tag that marks them. */
const marks: Record<string, TextStyle> = {
	strong: { fontWeight: '600' }, b: { fontWeight: '600' }, em: { fontStyle: 'italic' }, i: { fontStyle: 'italic' },
	del: { textDecorationLine: 'line-through' }, s: { textDecorationLine: 'line-through' }, ins: { textDecorationLine: 'underline' },
	mark: { backgroundColor: color.attentionSoft }, kbd: { fontFamily: mono, backgroundColor: color.muted }, small: type.sub, sub: type.foot, sup: type.foot
};

function inline(tokens: Token[] | undefined): ReactNode {
	return nest(tokens).map((token, i) => {
		const t = token as Tokens.Generic;
		const tag: string = t.type === 'element' ? t.tag : t.type;
		if (tag === 'br') return '\n';
		if (tag === 'codespan') return <Native key={i} style={styles.span}>{t.text}</Native>;
		if (tag === 'noteRef') return <Native key={i} style={type.foot}>[{t.label}]</Native>;
		if (tag === 'link' || tag === 'image') {
			// Pictures can't sit in native text: their description links to them.
			const words = tag === 'image' ? plain(t.text) || 'Image' : inline(t.tokens);
			const to = safeLink(t.href);
			if (!to) return <Native key={i} style={{ color: color.mutedFg }}>{words} [blocked]</Native>;
			return (
				<Native key={i} style={styles.link} accessibilityRole="link" onPress={() => openHref(to.url)} suppressHighlighting={false}>
					{words}
				</Native>
			);
		}
		return t.tokens?.length ? <Native key={i} style={marks[tag]}>{inline(t.tokens)}</Native> : plain(t.text ?? t.raw);
	});
}

const asked = new Set<string>();

/** A picture from another site, which would learn who looks at it when: it loads once asked for. */
function Picture({ src, from, alt }: { src: string; from: string; alt: string }) {
	const [shown, setShown] = useState(() => asked.has(src));
	if (shown) return <Image source={src} style={styles.image} contentFit="contain" contentPosition="left" accessibilityLabel={alt} />;
	return (
		<Tap label={`Show the picture${alt && ` ${alt}`} from ${from}`} onPress={() => (asked.add(src), setShown(true))}>
			<Row gap={space.m} style={styles.picture}>
				<Icon name="photo" size={18} tone="muted" />
				<Column gap={6} fill>
					{!!alt && <Text kind="sub">{alt}</Text>}
					<Text kind="foot" tone="muted">
						Tap to load it from {from}
					</Text>
				</Column>
			</Row>
		</Tap>
	);
}

const blocks = /^(paragraph|heading|code|blockquote|alert|hr|list|table|note|def|checkbox)$/;
const blockTags = /^(p|div|center|details|summary|blockquote|ul|ol|li|h[1-6]|table|thead|tbody|tr|th|td|pre|hr)$/;
const isBlock = (t: Token) => (t.type === 'element' ? blockTags.test((t as { tag: string }).tag) : blocks.test(t.type));

/** Tokens under each other: every block by itself, the words between them as one text. */
function Blocks({ tokens, style, ...how }: How & { tokens: Token[] | undefined; style?: StyleProp<TextStyle> }) {
	const groups: Token[][] = [];
	for (const t of nest(tokens)) {
		const last = groups.at(-1);
		if (last && !isBlock(t) && !isBlock(last[0])) last.push(t);
		else groups.push([t]);
	}
	return groups.map((g, i) =>
		isBlock(g[0]) ? (
			<Block key={i} {...how} token={g[0]} writing={how.writing && i === groups.length - 1} />
		) : (
			<Text key={i} selectable={!how.fixed} kind={how.small ? 'sub' : 'body'} tone={how.muted ? 'muted' : 'default'} style={style}>
				{inline(g)}
			</Text>
		)
	);
}

const alerts: Record<string, Tone> = { note: 'info', tip: 'success', important: 'info', warning: 'warning', caution: 'destructive' };

const Block = memo(function Block({ token, ...how }: How & { token: Token }) {
	const t = token as Tokens.Generic;
	const tag: string = t.type === 'element' ? t.tag : t.type;
	const kind = how.small ? 'sub' : 'body';
	switch (tag) {
		case 'def':
		case 'checkbox':
			return null;
		case 'paragraph': {
			const all = nest(t.tokens) as Tokens.Image[];
			const from = all.length === 1 && all[0].type === 'image' && /^https:/.test(all[0].href) && safeLink(all[0].href);
			if (from) return <Picture src={from.url} from={from.host!} alt={plain(all[0].text)} />;
			break;
		}
		case 'heading':
		case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
			return (
				<Text selectable={!how.fixed} accessibilityRole="header" kind={tag === 'h1' || t.depth === 1 ? 'title' : 'heading'} style={styles.heading}>
					{inline(t.tokens)}
				</Text>
			);
		case 'code':
			return <Code code={t.text} lang={(t.lang ?? '').split(/\s/)[0]} copy={how.fixed} writing={how.writing} />;
		case 'alert':
		case 'blockquote':
			return (
				<View style={styles.quote}>
					{t.kind && <Text kind="sub" weight="600" tone={alerts[t.kind]}>{t.kind[0].toUpperCase() + t.kind.slice(1)}</Text>}
					<Blocks {...how} tokens={t.tokens} muted={!t.kind} />
				</View>
			);
		case 'details': {
			const [head] = (t.tokens as Tokens.Generic[]).filter((x) => x.tag === 'summary');
			return (
				<Fold label="Details" head={<Text kind={kind} weight="600" fill>{head ? inline(head.tokens) : 'Details'}</Text>}>
					<Column gap={space.m}><Blocks {...how} tokens={t.tokens!.filter((x) => x !== head)} /></Column>
				</Fold>
			);
		}
		case 'hr':
			return <View style={styles.rule} />;
		case 'note':
			return (
				<Row top>
					<Text kind="foot" tone="muted">{t.label}.</Text>
					<Column fill><Blocks {...how} tokens={t.tokens} small muted /></Column>
				</Row>
			);
		case 'list': {
			const { items, ordered, start } = t as Tokens.List;
			return (
				<Column gap={6}>
					{items.map((item, i) => (
						<Row key={i} top>
							{item.task ? (
								<Icon name={item.checked ? 'checkmark.square' : 'square'} size={15} tone="muted" style={styles.check} />
							) : (
								<Text kind={kind} tone="muted" style={styles.bullet}>
									{ordered ? `${Number(start || 1) + i}.` : '•'}
								</Text>
							)}
							<Column gap={6} fill><Blocks {...how} tokens={item.tokens} /></Column>
						</Row>
					))}
				</Column>
			);
		}
		case 'table': {
			if (!t.header) break; // one in HTML: its cells under each other
			const { header, rows } = t as Tokens.Table;
			// Columns as wide as their longest cell, within reason: rows can't size each other in flexbox.
			const widths = header.map((_, c) => Math.min(260, Math.max(56, 8.5 * Math.max(...[header, ...rows].map((r) => r[c]?.text.length ?? 0)) + 2 * space.m)));
			return (
				<ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.table}>
					<View>
						{[header, ...rows].map((cells, r) => (
							<Row key={r} gap={0} top style={r > 0 && styles.line}>
								{cells.map((c, i) => (
									<Text key={i} selectable={!how.fixed} kind="sub" weight={r ? undefined : '600'} style={[styles.cell, { width: widths[i], textAlign: c.align ?? undefined }]}>
										{inline(c.tokens)}
									</Text>
								))}
							</Row>
						))}
					</View>
				</ScrollView>
			);
		}
	}
	return <Blocks {...how} tokens={t.tokens} />;
});

/** Markdown as native text. While a text streams in (`live`), only the block being written renders again. */
export const Markdown = memo(function Markdown({ text, live, ...how }: Pick<How, 'fixed' | 'small'> & { text: string; live?: boolean }) {
	const [read] = useState(reader);
	return <View style={styles.blocks}><Blocks {...how} tokens={read(text, live)} writing={live} /></View>;
});

const styles = StyleSheet.create({
	blocks: { gap: space.m },
	span: { fontFamily: mono, fontSize: 15, backgroundColor: color.muted },
	link: { textDecorationLine: 'underline', textDecorationColor: color.mutedFg },
	heading: { marginTop: space.xs },
	image: { width: '100%', height: 220, borderRadius: radius.m },
	picture: { minHeight: touch, paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.muted },
	quote: { borderLeftWidth: 3, borderLeftColor: color.border, paddingLeft: space.m, gap: space.s },
	rule: { height: hairline, backgroundColor: color.border, marginVertical: space.xs },
	bullet: { minWidth: 16, textAlign: 'right' },
	check: { width: 16, paddingTop: 4 },
	table: { alignSelf: 'flex-start', maxWidth: '100%', flexGrow: 0, borderWidth: hairline, borderColor: color.border, borderRadius: radius.m },
	line: { borderTopWidth: hairline, borderTopColor: color.border },
	cell: { paddingHorizontal: space.m, paddingVertical: space.s }
});
