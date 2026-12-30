import type { ReactNode } from 'react';
import { Modal, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './button';
import { Row } from './stack';
import { Text } from './text';
import { color, sheet, space, touch } from './theme';

type OverProps = { title: string; onClose: () => void; /** Buttons at the end of the header. */ actions?: ReactNode; /** iOS's own top of the sheet. */ head?: ReactNode; children: ReactNode };

/** Something to read over the page, for what has no address of its own: Material's full-screen dialog, which the cross and system back close. */
export function Over({ title, onClose, actions, children }: OverProps) {
	const insets = useSafeAreaInsets();
	return (
		<Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
			<View style={[styles.page, { paddingTop: insets.top }]}>
				<Row gap={space.xs} style={styles.bar}>
					<IconButton icon="xmark" label="Close" size={20} onPress={onClose} style={styles.button} />
					<Text kind="heading" accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.3} fill style={styles.title}>
						{title}
					</Text>
					{actions}
				</Row>
				{children}
			</View>
		</Modal>
	);
}

const styles = sheet(() => ({
	page: { flex: 1, backgroundColor: color.bg },
	bar: { minHeight: 64, paddingHorizontal: space.xs },
	button: { width: touch, height: touch },
	title: { fontSize: 20, lineHeight: 28 }
}));
