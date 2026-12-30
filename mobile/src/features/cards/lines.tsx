import { use, useState } from 'react';
import { View } from 'react-native';
import { color, haptic, Hold, radius, sheet, space, Tap, Text, themed, type Tone } from '@/ui';

/** Long outputs show their first lines; "Show more" renders the rest. */
const FOLD = 20;
// One native text lays out all its lines at once: long ones go in pieces.
const PIECE = 200;

const pieces = (lines: string[]) => Array.from({ length: Math.ceil(lines.length / PIECE) }, (_, i) => lines.slice(i * PIECE, (i + 1) * PIECE).join('\n'));

/** The first of many lines, and what shows how many are left out until a tap. */
function useFolded(lines: string[], full: boolean) {
	const hold = use(Hold);
	const [all, setAll] = useState(full);
	const shown = all ? lines : lines.slice(0, FOLD);
	const more = shown.length < lines.length && (
		<Tap onPress={() => (haptic.pick(), hold(), setAll(true))} style={styles.more}>
			<Text kind="foot" tone="muted" weight="600">
				Show {lines.length - shown.length} more lines
			</Text>
		</Tap>
	);
	return [shown, more] as const;
}

/** What a command or a tool printed, folded to its first lines. */
export function Output({ lines, tone = 'default', full = false, prompt, end }: { lines: string[]; tone?: Tone; full?: boolean; /** The command above it. */ prompt?: string; /** "exit 1", under it. */ end?: string }) {
	const [shown, more] = useFolded(lines, full);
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
			{more}
			{!!end && (
				<Text kind="code" tone={end === 'exit 0' ? 'muted' : 'destructive'} style={styles.end}>
					{end}
				</Text>
			)}
		</View>
	);
}

const looks: Record<string, { ink: typeof color.fg; fill: typeof color.fg } | undefined> = themed(() => ({
	'+': { ink: color.diffAddFg, fill: color.diffAdd },
	'-': { ink: color.diffDelFg, fill: color.diffDel }
}));

/** The lines of a small diff: "+added", "-removed", " kept", "@@" between hunks. */
export function EditLines({ lines, full = false }: { lines: string[]; full?: boolean }) {
	const [shown, more] = useFolded(lines, full);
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
			{more}
		</View>
	);
}

const styles = sheet(() => ({
	box: { backgroundColor: color.muted, borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden' },
	pad: { paddingHorizontal: space.m, paddingVertical: space.s },
	diff: { paddingVertical: space.s },
	diffLine: { paddingHorizontal: space.m },
	more: { minHeight: 40, justifyContent: 'center', paddingHorizontal: space.m },
	end: { paddingHorizontal: space.m, paddingBottom: space.s }
}));
