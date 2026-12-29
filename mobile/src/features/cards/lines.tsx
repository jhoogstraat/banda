import { use, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, haptic, radius, space, Text, type Tone } from '@/ui';
import { Hold } from './hold';

/** Long outputs show their first lines; "Show more" renders the rest. */
export const FOLD = 20;
// One native text lays out all its lines at once: long ones go in pieces.
const PIECE = 200;

const pieces = (lines: string[]) => Array.from({ length: Math.ceil(lines.length / PIECE) }, (_, i) => lines.slice(i * PIECE, (i + 1) * PIECE).join('\n'));

export function More({ hidden, onPress }: { hidden: number; onPress: () => void }) {
	const hold = use(Hold);
	return (
		<Pressable
			accessibilityRole="button"
			onPress={() => {
				haptic.pick();
				hold();
				onPress();
			}}
			style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}
		>
			<Text kind="foot" tone="muted" weight="600">
				Show {hidden} more lines
			</Text>
		</Pressable>
	);
}

/** What a command or a tool printed, folded to its first lines. */
export function Output({ lines, tone = 'default', full = false, prompt, end }: { lines: string[]; tone?: Tone; full?: boolean; /** The command above it. */ prompt?: string; /** "exit 1", under it. */ end?: string }) {
	const [all, setAll] = useState(full);
	const shown = all ? lines : lines.slice(0, FOLD);
	return (
		<View style={[styles.box, tone === 'destructive' && { backgroundColor: color.destructiveSoft }]}>
			<View style={styles.pad}>
				{prompt !== undefined && (
					<Text selectable kind="code" weight="600" maxFontSizeMultiplier={2}>
						<Text kind="code" tone="muted">
							${' '}
						</Text>
						{prompt}
					</Text>
				)}
				{pieces(shown).map((text, i) => (
					<Text key={i} selectable kind="code" tone={tone} maxFontSizeMultiplier={2}>
						{text}
					</Text>
				))}
			</View>
			{lines.length > shown.length && <More hidden={lines.length - shown.length} onPress={() => setAll(true)} />}
			{!!end && (
				<Text kind="code" tone={end === 'exit 0' ? 'muted' : 'destructive'} style={styles.end}>
					{end}
				</Text>
			)}
		</View>
	);
}

const looks = {
	'+': { ink: color.diffAddFg, fill: color.diffAdd },
	'-': { ink: color.diffDelFg, fill: color.diffDel }
} as Record<string, { ink: typeof color.fg; fill: typeof color.fg } | undefined>;

/** The lines of a small diff: "+added", "-removed", " kept", "@@" between hunks. */
export function EditLines({ lines, full = false }: { lines: string[]; full?: boolean }) {
	const [all, setAll] = useState(full);
	const shown = all ? lines : lines.slice(0, FOLD);
	return (
		<View style={styles.box}>
			<View style={styles.diff}>
				{shown.map((line, i) => {
					const look = looks[line[0]];
					return (
						<Text key={i} kind="code" tone="muted" maxFontSizeMultiplier={2} style={[styles.diffLine, look && { color: look.ink, backgroundColor: look.fill }]}>
							{line.startsWith('@@') ? '⋯' : line || ' '}
						</Text>
					);
				})}
			</View>
			{lines.length > shown.length && <More hidden={lines.length - shown.length} onPress={() => setAll(true)} />}
		</View>
	);
}

const styles = StyleSheet.create({
	box: { backgroundColor: color.muted, borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden' },
	pad: { paddingHorizontal: space.m, paddingVertical: 10 },
	diff: { paddingVertical: 6 },
	diffLine: { paddingHorizontal: space.m },
	more: { minHeight: 40, justifyContent: 'center', paddingHorizontal: space.m },
	end: { paddingHorizontal: space.m, paddingBottom: space.s }
});
