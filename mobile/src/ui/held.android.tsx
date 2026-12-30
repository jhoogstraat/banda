import type { ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { chooseFrom } from './choose';
import type { SFSymbol } from './icon';

export type HeldAction = { title: string; icon: SFSymbol; run: () => void };

/** Something in the chat that has a menu when it is held: a sheet from below. */
export function Held({ actions, style, children }: { actions: HeldAction[]; style?: StyleProp<ViewStyle>; children: ReactNode }) {
	if (!actions.length) return <View style={style}>{children}</View>;
	return (
		<Pressable accessible={false} accessibilityRole="none" onLongPress={() => chooseFrom([actions])} style={style}>
			{children}
		</Pressable>
	);
}
