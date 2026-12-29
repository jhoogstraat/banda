import type { ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { Link } from 'expo-router';
import type { SFSymbol } from './icon';

export type HeldAction = { title: string; icon: SFSymbol; run: () => void };

/** Something in the chat that has a menu when it is held: the system's, which lifts it off the page. */
export function Held({ actions, style, children }: { actions: HeldAction[]; style?: StyleProp<ViewStyle>; children: ReactNode }) {
	if (!actions.length) return <View style={style}>{children}</View>;
	return (
		// Only a link has this menu in expo-router, so it is one that leads nowhere.
		<Link href="/threads" onPress={(e) => e.preventDefault()} asChild>
			<Link.Trigger>
				<Pressable accessible={false} accessibilityRole="none">
					<View style={style}>{children}</View>
				</Pressable>
			</Link.Trigger>
			<Link.Menu>
				{actions.map((a) => (
					<Link.MenuAction key={a.title} title={a.title} icon={a.icon} onPress={a.run} />
				))}
			</Link.Menu>
		</Link>
	);
}
