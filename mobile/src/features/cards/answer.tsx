import { useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { Button, Column, ErrorText, Field, Fold, Icon, Row, space, Text, type SFSymbol } from '@/ui';

/** An answered card: one line that says how it ended; a tap shows what it was about. */
export const Settled = ({ good, text, children }: { good: boolean; text: string; children: ReactNode }) => (
	<Fold
		label={text}
		style={styles.settled}
		head={
			<>
				<Icon name={good ? 'checkmark' : 'xmark'} size={13} tone={good ? 'success' : 'muted'} style={styles.mark} />
				<Text kind="sub" tone="muted" fill>
					{text}
				</Text>
			</>
		}
	>
		{children}
	</Fold>
);

/** What the card asks, on the marker behind its icon. */
export const Ask = ({ icon, children }: { icon: SFSymbol; children: ReactNode }) => (
	<Row top>
		<Icon name={icon} size={18} style={styles.icon} />
		<Text kind="callout" tone="attention" fill>
			{children}
		</Text>
	</Row>
);

/** Small, for a line of text. */
export const Spinner = () => <ActivityIndicator size="small" style={styles.spinner} />;

export const Waiting = ({ text }: { text: string }) => (
	<Row>
		<Spinner />
		<Text kind="sub" tone="muted" fill>
			{text}
		</Text>
	</Row>
);

type Props = {
	busy: boolean;
	error: string;
	/** The button that says no, and what its note is for. */
	no: string;
	hint: string;
	onNo: (note: string) => void;
	/** The buttons that say yes. */
	children: ReactNode;
	/** One more beside the no. */
	more?: ReactNode;
};

/** The buttons of a card that waits on me: yes in one tap, no with a note if it needs one. */
export function Answer({ busy, error, no, hint, onNo, children, more }: Props) {
	const [note, setNote] = useState<string>();
	const refuse = () => onNo(note?.trim() ?? '');
	return (
		<Column>
			{children}
			{note !== undefined && <Field value={note} onChangeText={setNote} autoFocus placeholder={hint} accessibilityLabel={hint} returnKeyType="send" onSubmitEditing={refuse} />}
			<Row wrap>
				<Button title={no} icon="xmark" disabled={busy} onPress={refuse} style={styles.grow} />
				{note === undefined && <Button title="Add a note" disabled={busy} accessibilityLabel={`Add a note: ${hint}`} onPress={() => setNote('')} style={styles.grow} />}
				{more}
			</Row>
			<ErrorText text={error} />
		</Column>
	);
}

const styles = StyleSheet.create({
	settled: { gap: space.s, paddingLeft: 26, paddingBottom: space.s },
	mark: { width: 18, alignItems: 'center' },
	icon: { paddingTop: 1 },
	spinner: { width: 16, height: 16, transform: [{ scale: 0.7 }] },
	grow: { flexGrow: 1 }
});
