import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Button, color, hairline, Icon, space, Text, type SFSymbol, type Tone } from '@/ui';

export type Link = { title: string; run: () => void };

/** An event as one line across the chat, between rules, with an action if there is one. */
export const Divider = ({ text, tone = 'muted', link }: { text: string; tone?: Tone; link?: Link }) => (
	<View style={styles.divider}>
		<View style={styles.rule} />
		<View style={styles.words}>
			<Text kind="foot" tone={tone} center>
				{text}
			</Text>
			{link && (
				<Pressable accessibilityRole="button" onPress={link.run} hitSlop={13} style={({ pressed }) => pressed && { opacity: 0.6 }}>
					<Text kind="foot" weight="600" style={styles.action}>
						{link.title}
					</Text>
				</Pressable>
			)}
		</View>
		<View style={styles.rule} />
	</View>
);

/** An event as a quiet line behind its icon. `href` opens what it is about. */
export function Line({ icon, tone = 'muted', iconTone = tone, mark, children, href, hint, link }: { icon: SFSymbol; tone?: Tone; iconTone?: Tone; mark?: ReactNode; children: ReactNode; href?: string; hint?: string; link?: Link }) {
	const line = (
		<>
			<Icon name={icon} size={14} tone={iconTone} style={styles.icon} />
			{mark && <View style={styles.mark}>{mark}</View>}
			<View style={styles.text}>
				<Text kind="sub" tone={tone}>
					{children}
				</Text>
				{link && <Button title={link.title} small onPress={link.run} style={styles.button} />}
			</View>
			{!!href && <Icon name="chevron.right" size={11} tone="muted" style={styles.icon} />}
		</>
	);
	if (!href) return <View style={styles.line}>{line}</View>;
	return (
		<Pressable accessibilityRole="link" accessibilityHint={hint} onPress={() => router.push(href as never)} hitSlop={{ top: 6, bottom: 6 }} style={({ pressed }) => [styles.line, pressed && { opacity: 0.6 }]}>
			{line}
		</Pressable>
	);
}

export const Strong = ({ children }: { children: ReactNode }) => (
	<Text kind="sub" weight="600">
		{children}
	</Text>
);

const styles = StyleSheet.create({
	divider: { flexDirection: 'row', alignItems: 'center', gap: space.m },
	rule: { flex: 1, minWidth: space.m, height: hairline, backgroundColor: color.border },
	words: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: space.m, maxWidth: '80%' },
	line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.s, minHeight: 32, paddingVertical: 6 },
	icon: { width: 18, alignItems: 'center', paddingTop: 3 },
	mark: { paddingTop: 6 },
	text: { flex: 1, gap: space.s },
	button: { alignSelf: 'flex-start' },
	action: { textDecorationLine: 'underline' }
});
