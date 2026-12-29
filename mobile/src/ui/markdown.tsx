import { memo, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text as Native, View, type StyleProp, type TextStyle } from 'react-native';
import { Image } from 'expo-image';
import type { Token, Tokens } from 'marked';
import { openHref } from '@/state/links';
import { Code } from './code';
import { Icon } from './icon';
import { blocksOf, growing } from './lex';
import { Text } from './text';
import { color, hairline, mono, radius, space, touch, type } from './theme';

const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const plain = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m) => entities[m]);

type Extra = {
	/** Shows a run of plain text, e.g. with mentions marked. */
	text?: (s: string) => ReactNode;
	/** The text can't be selected where a long press opens a menu; its code blocks get a copy button instead. */
	fixed?: boolean;
};

function inline(tokens: Token[] | undefined, extra: Extra): ReactNode {
	return tokens?.map((t, i) => {
		switch (t.type) {
			case 'strong':
				return <Native key={i} style={styles.bold}>{inline(t.tokens, extra)}</Native>;
			case 'em':
				return <Native key={i} style={styles.italic}>{inline(t.tokens, extra)}</Native>;
			case 'del':
				return <Native key={i} style={styles.struck}>{inline(t.tokens, extra)}</Native>;
			case 'codespan':
				return <Native key={i} style={styles.span}>{plain(t.text)}</Native>;
			case 'br':
				return '\n';
			case 'link':
				return (
					<Native key={i} style={styles.link} accessibilityRole="link" onPress={() => openHref(t.href)} suppressHighlighting={false}>
						{inline(t.tokens, extra)}
					</Native>
				);
			case 'image': // Inline images can't sit in native text: their description links to them.
				return <Native key={i} style={styles.link} accessibilityRole="link" onPress={() => openHref(t.href)}>{t.text || 'Image'}</Native>;
			case 'escape':
				return t.text;
			case 'html':
				return /^<br/i.test(t.raw) ? '\n' : t.raw.replace(/<[^>]*>/g, '');
			default: {
				if ('tokens' in t && t.tokens?.length) return <Native key={i}>{inline(t.tokens, extra)}</Native>;
				const text = plain('text' in t ? String(t.text) : t.raw);
				return extra.text ? <Native key={i}>{extra.text(text)}</Native> : text;
			}
		}
	});
}

const asked = new Set<string>();

/** A picture from another site, which would learn who looks at it when: it loads once asked for. */
function Picture({ src, alt }: { src: string; alt: string }) {
	const [shown, setShown] = useState(() => asked.has(src));
	if (shown) return <Image source={src} style={styles.image} contentFit="contain" contentPosition="left" accessibilityLabel={alt} />;
	const from = /^https:\/\/([^/?#]*)/.exec(src)?.[1];
	return (
		<Pressable accessibilityRole="button" accessibilityLabel={`Show the picture${alt && ` ${alt}`} from ${from}`} onPress={() => (asked.add(src), setShown(true))} style={({ pressed }) => [styles.picture, pressed && { opacity: 0.6 }]}>
			<Icon name="photo" size={18} tone="muted" />
			<View style={styles.content}>
				{!!alt && <Text kind="sub">{alt}</Text>}
				<Text kind="foot" tone="muted">
					Tap to load it from {from}
				</Text>
			</View>
		</Pressable>
	);
}

function Block({ token: t, extra, style, writing }: { token: Token; extra: Extra; style?: StyleProp<TextStyle>; /** The text's end, still being written. */ writing?: boolean }) {
	switch (t.type) {
		case 'space':
		case 'def':
			return null;
		case 'heading':
			return (
				<Text selectable={!extra.fixed} accessibilityRole="header" kind={t.depth <= 1 ? 'title' : 'heading'} style={[style, styles.heading]}>
					{inline(t.tokens, extra)}
				</Text>
			);
		case 'paragraph': {
			const only = t.tokens?.length === 1 && t.tokens[0].type === 'image' ? (t.tokens[0] as Tokens.Image) : undefined;
			if (only && /^https:/.test(only.href)) return <Picture src={only.href} alt={only.text} />;
			return <Text selectable={!extra.fixed} style={style}>{inline(t.tokens, extra)}</Text>;
		}
		case 'text':
			return <Text selectable={!extra.fixed} style={style}>{t.tokens ? inline(t.tokens, extra) : plain(t.text)}</Text>;
		case 'code':
			return <Code code={t.text} lang={(t.lang ?? '').split(/\s/)[0]} copy={extra.fixed} writing={writing} />;
		case 'blockquote':
			return <View style={styles.quote}>{t.tokens?.map((x, i) => <Block key={i} token={x} extra={extra} style={[style, { color: color.mutedFg }]} writing={writing} />)}</View>;
		case 'hr':
			return <View style={styles.rule} />;
		case 'list':
			return (
				<View style={styles.list}>
					{(t as Tokens.List).items.map((item, i) => (
						<View key={i} style={styles.item}>
							{item.task ? (
								<Icon name={item.checked ? 'checkmark.square' : 'square'} size={15} tone="muted" style={styles.check} />
							) : (
								<Text tone="muted" style={[style, styles.bullet]}>
									{(t as Tokens.List).ordered ? `${Number((t as Tokens.List).start || 1) + i}.` : '•'}
								</Text>
							)}
							<View style={styles.content}>{item.tokens.filter((x) => x.type !== 'checkbox').map((x, n) => <Block key={n} token={x} extra={extra} style={style} writing={writing} />)}</View>
						</View>
					))}
				</View>
			);
		case 'table': {
			const table = t as Tokens.Table;
			// Columns as wide as their longest cell, within reason: rows can't size each other in flexbox.
			const widths = table.header.map((h, c) => Math.min(260, Math.max(56, 8.5 * Math.max(h.text.length, ...table.rows.map((r) => r[c]?.text.length ?? 0)) + 2 * space.m)));
			const row = (cells: Tokens.TableCell[], head: boolean, key: number) => (
				<View key={key} style={[styles.row, !head && styles.rowLine]}>
					{cells.map((c, i) => (
						<Text key={i} selectable={!extra.fixed} kind="sub" weight={head ? '600' : undefined} style={{ width: widths[i], paddingHorizontal: space.m, paddingVertical: space.s, textAlign: c.align ?? undefined }}>
							{inline(c.tokens, extra)}
						</Text>
					))}
				</View>
			);
			return (
				<ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.table}>
					<View>
						{row(table.header, true, -1)}
						{table.rows.map((r, i) => row(r, false, i))}
					</View>
				</ScrollView>
			);
		}
		case 'html': {
			const text = t.raw.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '').trim();
			return text ? <Text selectable={!extra.fixed} style={style}>{plain(text)}</Text> : null;
		}
		default:
			return 'text' in t ? <Text selectable={!extra.fixed} style={style}>{plain(String(t.text))}</Text> : null;
	}
}
const MemoBlock = memo(Block, (a, b) => a.token.raw === b.token.raw && a.token.type === b.token.type && a.extra === b.extra && a.style === b.style && a.writing === b.writing);

const none: Extra = {};

/** Markdown as native text. While a text streams in (`live`), only the block being written renders again. */
export const Markdown = memo(function Markdown({ text, extra = none, small, live }: { text: string; extra?: Extra; small?: boolean; live?: boolean }) {
	const [grow] = useState(growing);
	const blocks = useMemo(() => (live ? grow : blocksOf)(text), [text, live, grow]);
	return (
		<View style={styles.blocks}>
			{blocks.map((t, i) => (
				<MemoBlock key={i} token={t} extra={extra} style={small ? type.sub : undefined} writing={live && i === blocks.length - 1} />
			))}
		</View>
	);
});

const styles = StyleSheet.create({
	blocks: { gap: space.m },
	bold: { fontWeight: '600' },
	italic: { fontStyle: 'italic' },
	struck: { textDecorationLine: 'line-through' },
	span: { fontFamily: mono, fontSize: 15, backgroundColor: color.muted },
	link: { textDecorationLine: 'underline', textDecorationColor: color.mutedFg },
	heading: { marginTop: space.xs },
	image: { width: '100%', height: 220, borderRadius: radius.m },
	picture: { flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: touch, paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: radius.m, borderCurve: 'continuous', backgroundColor: color.muted },
	quote: { borderLeftWidth: 3, borderLeftColor: color.border, paddingLeft: space.m, gap: space.s },
	rule: { height: hairline, backgroundColor: color.border, marginVertical: space.xs },
	list: { gap: 6 },
	item: { flexDirection: 'row', gap: space.s },
	bullet: { minWidth: 16, textAlign: 'right' },
	check: { width: 16, paddingTop: 4 },
	content: { flex: 1, gap: 6 },
	table: { alignSelf: 'flex-start', maxWidth: '100%', flexGrow: 0, borderWidth: hairline, borderColor: color.border, borderRadius: radius.m },
	row: { flexDirection: 'row' },
	rowLine: { borderTopWidth: hairline, borderTopColor: color.border }
});
