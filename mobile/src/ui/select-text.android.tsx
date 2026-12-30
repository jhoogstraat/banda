import { ScrollView, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Over } from './over';
import { caret, color, sheet, space, type } from './theme';

/** A text by itself, to select a part of it: in a list a long press opens a menu instead. */
export const SelectText = ({ text, onClose }: { text: string; onClose: () => void }) => (
	<Over title="Select text" onClose={onClose}>
		<ScrollView contentContainerStyle={[styles.page, { paddingBottom: useSafeAreaInsets().bottom + space.l }]}>
			<Text selectable selectionColor={caret.selectionColor} maxFontSizeMultiplier={2.4} style={styles.text}>
				{text}
			</Text>
		</ScrollView>
	</Over>
);

const styles = sheet(() => ({
	page: { paddingHorizontal: space.l, paddingTop: space.s },
	text: { ...type.body, color: color.fg }
}));
