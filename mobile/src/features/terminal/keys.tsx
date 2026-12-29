import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { color, hairline, haptic, Icon, radius, space, Text, touch, type SFSymbol } from '@/ui';

type Key = { keys: string; label: string; text?: string; icon?: SFSymbol };
const before: Key[] = [
	{ keys: '\x1b', text: 'esc', label: 'Escape' },
	{ keys: '\t', text: 'tab', label: 'Tab' }
];
const after: Key[] = [
	{ keys: '\x03', text: '⌃C', label: 'Control C, stops what runs' },
	{ keys: '\x1b[A', icon: 'arrow.up', label: 'Up' },
	{ keys: '\x1b[B', icon: 'arrow.down', label: 'Down' },
	{ keys: '\x1b[D', icon: 'arrow.left', label: 'Left' },
	{ keys: '\x1b[C', icon: 'arrow.right', label: 'Right' },
	{ keys: '|', text: '|', label: 'Pipe' },
	{ keys: '/', text: '/', label: 'Slash' },
	{ keys: '~', text: '~', label: 'Tilde' },
	{ keys: '-', text: '-', label: 'Dash' }
];

type Props = { ctrl: boolean; onCtrl: () => void; onKey: (keys: string) => void; onPaste: () => void; onCopy: () => void; typing: boolean; onKeyboard: () => void };

/** The keys a phone's keyboard lacks, above it. Ctrl holds for the next key. */
export function Keys({ ctrl, onCtrl, onKey, onPaste, onCopy, typing, onKeyboard }: Props) {
	const key = (k: Key) => <Cap key={k.label} {...k} onPress={() => onKey(k.keys)} />;
	return (
		<View style={styles.bar}>
			<ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keys}>
				{before.map(key)}
				<Cap text="ctrl" label="Control, for the next key" on={ctrl} onPress={onCtrl} />
				{after.map(key)}
				<Cap icon="doc.on.clipboard" label="Paste" onPress={onPaste} />
				<Cap icon="doc.on.doc" label="Copy all output" onPress={onCopy} />
			</ScrollView>
			<Cap icon={typing ? 'keyboard.chevron.compact.down' : 'keyboard'} label={typing ? 'Hide the keyboard' : 'Show the keyboard'} onPress={onKeyboard} />
		</View>
	);
}

function Cap({ text, icon, label, on, onPress }: { text?: string; icon?: SFSymbol; label: string; on?: boolean; onPress: () => void }) {
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={{ selected: on }}
			onPress={() => {
				haptic.pick();
				onPress();
			}}
			hitSlop={{ top: 2, bottom: 2 }}
			style={({ pressed }) => [styles.cap, { backgroundColor: on ? color.primary : pressed ? color.pressed : color.muted }]}
		>
			{icon ? (
				<Icon name={icon} size={15} />
			) : (
				<Text kind="sub" weight="500" maxFontSizeMultiplier={1.4} style={on && { color: color.onPrimary }}>
					{text}
				</Text>
			)}
		</Pressable>
	);
}

const styles = StyleSheet.create({
	bar: { flexDirection: 'row', alignItems: 'center', paddingRight: space.s, borderTopWidth: hairline, borderColor: color.border, backgroundColor: color.bg },
	keys: { gap: 6, paddingHorizontal: space.s, paddingVertical: 6 },
	cap: { minWidth: touch, height: touch - 4, paddingHorizontal: space.m, borderRadius: radius.s, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' }
});
