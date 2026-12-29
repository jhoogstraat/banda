import { ActionSheetIOS, Alert, Platform } from 'react-native';
import { haptic } from './haptics';

export type Choice = { title: string; destructive?: boolean; run: () => void };

/** One of a few things to do, asked by the system. */
export function choose(choices: Choice[], title?: string) {
	haptic.tap();
	if (Platform.OS !== 'ios') return Alert.alert(title ?? '', undefined, choices.slice(0, 3).map((c) => ({ text: c.title, onPress: c.run })), { cancelable: true });
	const destructive = choices.findIndex((c) => c.destructive);
	ActionSheetIOS.showActionSheetWithOptions(
		{ title, options: [...choices.map((c) => c.title), 'Cancel'], cancelButtonIndex: choices.length, destructiveButtonIndex: destructive < 0 ? undefined : destructive },
		(i) => choices[i]?.run()
	);
}
