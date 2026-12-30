import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space } from '@/ui';

/** What is written in a sheet, clear of the keyboard. */
export const FormScroll = ({ style, children }: { style: StyleProp<ViewStyle>; children: ReactNode }) => (
	<KeyboardAwareScrollView contentContainerStyle={[style, { paddingBottom: useSafeAreaInsets().bottom + space.l }]} keyboardShouldPersistTaps="handled" bottomOffset={space.xl}>
		{children}
	</KeyboardAwareScrollView>
);
