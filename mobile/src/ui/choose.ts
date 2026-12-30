import { ActionSheetIOS } from 'react-native';
import { haptic } from './haptics';
import type { SFSymbol } from './icon';

/** `icon` is for Android, whose sheet has them. */
export type Choice = { title: string; icon?: SFSymbol; destructive?: boolean; run: () => void };

/** One of a few things to do, asked by the system. */
export function choose(choices: Choice[], title?: string) {
	haptic.tap();
	const destructive = choices.findIndex((c) => c.destructive);
	ActionSheetIOS.showActionSheetWithOptions(
		{ title, options: [...choices.map((c) => c.title), 'Cancel'], cancelButtonIndex: choices.length, destructiveButtonIndex: destructive < 0 ? undefined : destructive },
		(i) => choices[i]?.run()
	);
}
