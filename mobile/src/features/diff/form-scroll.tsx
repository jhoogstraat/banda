import type { ReactNode } from 'react';
import { ScrollView, type StyleProp, type ViewStyle } from 'react-native';

/** What is written in a sheet, clear of the keyboard. */
export const FormScroll = ({ style, children }: { style: StyleProp<ViewStyle>; children: ReactNode }) => (
	<ScrollView contentContainerStyle={style} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
		{children}
	</ScrollView>
);
