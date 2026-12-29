import { memo, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text as Native, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { highlight, type Span } from '@web/chat/highlight.ts';
import { prefs } from '@/state/prefs';
import { useStore } from '@/state/store';
import { IconButton } from './button';
import { haptic } from './haptics';
import { Row } from './stack';
import { Text } from './text';
import { color, radius, space, syntax, type } from './theme';

/** A line of highlighted code, inside a Text. */
export const spans = (line: Span[]) =>
	line.map((s, i) => (
		<Native key={i} style={s.kind && { color: syntax[s.kind] }}>
			{s.text}
		</Native>
	));

/** Copies a text and says so with a tick. */
function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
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
	const lines = useMemo(() => highlight(code.replace(/\n$/, ''), writing ? '' : lang), [code, lang, writing]);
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
				<Row gap={0} style={styles.bar}>
					<Text kind="caption" tone="muted" numberOfLines={1} fill>
						{lang}
					</Text>
					<CopyButton text={code} label="Copy the code" />
				</Row>
			)}
			{(wrap ?? wraps) ? <View style={[styles.pad, copy && styles.under]}>{text}</View> : <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.pad, copy && styles.under]}>{text}</ScrollView>}
		</View>
	);
});

const styles = StyleSheet.create({
	block: { backgroundColor: color.muted, borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden' },
	bar: { paddingLeft: space.m, paddingRight: 2 },
	pad: { paddingHorizontal: space.m, paddingVertical: space.s },
	under: { paddingTop: 0 }
});
