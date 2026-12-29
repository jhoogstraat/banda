import { Modal, StyleSheet, TextInput, View } from 'react-native';
import { Button } from './button';
import { color, space, type } from './theme';

/** A text by itself, to select a part of it: in a list a long press opens a menu instead. */
export const SelectText = ({ text, onClose }: { text: string; onClose: () => void }) => (
	<Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
		<View style={styles.page}>
			<Button title="Done" look="plain" onPress={onClose} style={styles.done} />
			{/* iOS selects parts only in a text view. */}
			<TextInput multiline editable={false} value={text} accessibilityLabel="Text to select" style={styles.text} />
		</View>
	</Modal>
);

const styles = StyleSheet.create({
	page: { flex: 1, backgroundColor: color.bg },
	done: { alignSelf: 'flex-end', marginTop: space.s, marginRight: space.s },
	text: { flex: 1, ...type.body, color: color.fg, paddingHorizontal: space.l, paddingBottom: space.xl }
});
