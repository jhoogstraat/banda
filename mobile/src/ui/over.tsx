import type { ReactNode } from 'react';
import { Modal, View } from 'react-native';
import { color } from './theme';

type OverProps = { title: string; onClose: () => void; /** Buttons at the end of Android's header. */ actions?: ReactNode; /** The top of the sheet on iOS. */ head?: ReactNode; children: ReactNode };

/** Something to read over the page, for what has no address of its own: a sheet. */
export const Over = ({ onClose, head, children }: OverProps) => (
	<Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
		<View style={{ flex: 1, backgroundColor: color.bg }}>
			{head}
			{children}
		</View>
	</Modal>
);
