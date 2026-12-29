import { use, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { haptic, Icon, space, Text, touch, type SFSymbol } from '@/ui';
import { Hold } from './hold';

/** Runs a call and says what it failed with; true when it worked. */
export type Act = (call: Promise<unknown>) => Promise<boolean>;

/** Sends one answer at a time. It stays busy after the one that worked, until the event that settles the card arrives. */
export function useAnswer(act: Act) {
	const [busy, setBusy] = useState(false);
	async function send(call: Promise<unknown>, { settles = true } = {}) {
		setBusy(true);
		const ok = await act(call);
		if (ok) haptic.done();
		else haptic.failed();
		if (!ok || !settles) setBusy(false);
	}
	return { busy, send };
}

/** An answered card: one line that says how it ended; a tap shows what it was about. */
export function Settled({ good, text, children }: { good: boolean; text: string; children?: ReactNode }) {
	const hold = use(Hold);
	const [open, setOpen] = useState(false);
	return (
		<View>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={text}
				accessibilityState={{ expanded: open }}
				onPress={() => {
					haptic.pick();
					hold();
					setOpen(!open);
				}}
				style={({ pressed }) => [styles.line, pressed && { opacity: 0.6 }]}
			>
				<Icon name={good ? 'checkmark' : 'xmark'} size={13} tone={good ? 'success' : 'muted'} style={styles.mark} />
				<Text kind="sub" tone="muted" style={styles.text}>
					{text}
				</Text>
				<Icon name={open ? 'chevron.down' : 'chevron.right'} size={11} tone="muted" />
			</Pressable>
			{open && <View style={styles.body}>{children}</View>}
		</View>
	);
}

/** What the card asks, behind its icon. */
export const Ask = ({ icon, children }: { icon: SFSymbol; children: ReactNode }) => (
	<View style={styles.ask}>
		<Icon name={icon} size={18} style={styles.askIcon} />
		<Text kind="callout" style={styles.text}>
			{children}
		</Text>
	</View>
);

export const WaitingFor = ({ text }: { text: string }) => (
	<View style={styles.waiting}>
		<ActivityIndicator size="small" style={styles.spinner} />
		<Text kind="sub" tone="muted" style={styles.text}>
			{text}
		</Text>
	</View>
);

const styles = StyleSheet.create({
	line: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: touch },
	mark: { width: 18, alignItems: 'center' },
	text: { flex: 1 },
	body: { gap: space.s, paddingLeft: 26, paddingBottom: space.s },
	ask: { flexDirection: 'row', gap: space.s },
	askIcon: { paddingTop: 1 },
	waiting: { flexDirection: 'row', alignItems: 'center', gap: space.s },
	spinner: { transform: [{ scale: 0.7 }] }
});
