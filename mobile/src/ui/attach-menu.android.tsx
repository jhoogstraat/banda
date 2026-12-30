import { StyleSheet, View } from 'react-native';
import type { Source } from '@/state/attach';
import { Icon } from './icon';
import { Menu, type MenuItem } from './menu';
import { touch } from './theme';

/** Where a file comes from, as the entries of a menu. */
export const sources = (onPick: (source: Source) => void): MenuItem[] => [
	{ title: 'Photos', icon: 'photo.on.rectangle', run: () => onPick('photos') },
	{ title: 'Camera', icon: 'camera', run: () => onPick('camera') },
	{ title: 'Files', icon: 'folder', run: () => onPick('files') },
	{ title: 'Paste picture', icon: 'doc.on.clipboard', run: () => onPick('paste') }
];

/** The "+" beside a message. */
export const AttachMenu = ({ onPick, disabled }: { onPick: (source: Source) => void; disabled?: boolean }) => (
	<Menu groups={[sources(onPick)]} label="Attach images or text files" disabled={disabled}>
		<View style={[styles.plus, disabled && styles.off]}>
			<Icon name="plus" size={20} />
		</View>
	</Menu>
);

const styles = StyleSheet.create({ plus: { width: touch, height: touch, alignItems: 'center', justifyContent: 'center' }, off: { opacity: 0.4 } });
