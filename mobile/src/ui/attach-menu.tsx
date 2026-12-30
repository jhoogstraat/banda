import { Host, Image, Menu } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled as off, foregroundStyle, frame } from '@expo/ui/swift-ui/modifiers';
import type { Source } from '@/state/attach';
import { Items, type MenuItem } from './menu';
import { color, touch } from './theme';

/** Where a file comes from, as the entries of a menu. */
export const sources = (onPick: (source: Source) => void): MenuItem[] => [
	{ title: 'Photo library', icon: 'photo.on.rectangle', run: () => onPick('photos') },
	{ title: 'Camera', icon: 'camera', run: () => onPick('camera') },
	{ title: 'Files', icon: 'folder', run: () => onPick('files') },
	{ title: 'Paste picture', icon: 'doc.on.clipboard', run: () => onPick('paste') }
];

/** The "+" beside a message. */
export const AttachMenu = ({ onPick, disabled }: { onPick: (source: Source) => void; disabled?: boolean }) => (
	<Host style={{ width: touch, height: touch }}>
		<Menu
			label={<Image systemName="plus" size={18} modifiers={[foregroundStyle(color.fg), frame({ width: touch, height: touch })]} />}
			modifiers={[accessibilityLabel('Attach images or text files'), off(!!disabled)]}
		>
			<Items items={sources(onPick)} />
		</Menu>
	</Host>
);
