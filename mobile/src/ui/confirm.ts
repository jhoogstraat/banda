import { ActionSheetIOS, Alert, type AlertType } from 'react-native';

/** Asks before something that can't be undone, or that others will see. Resolves to true when they agree. */
export const confirm = (title: string, message: string, action: string, destructive = false) =>
	new Promise<boolean>((done) =>
		ActionSheetIOS.showActionSheetWithOptions(
			{ title, message, options: [action, 'Cancel'], cancelButtonIndex: 1, destructiveButtonIndex: destructive ? 0 : undefined },
			(i) => done(i === 0)
		)
	);

/** Says something that no page has a place for. */
export const tell = (title: string, message: string) => Alert.alert(title, message);

/** Asks for one line of text, starting with `text`, and does `then` with it unless it is empty. */
export const ask = (title: string, message: string | undefined, action: string, then: (text: string) => void, text = '', type: AlertType = 'plain-text') =>
	Alert.prompt(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: action, isPreferred: true, onPress: (t?: string) => void (t?.trim() && then(t)) }], type, text);
