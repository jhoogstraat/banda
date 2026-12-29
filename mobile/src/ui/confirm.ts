import { ActionSheetIOS, Alert, Platform } from 'react-native';

/** Asks before something that can't be undone, or that others will see. Resolves to true when they agree. */
export const confirm = (title: string, message: string, action: string, destructive = false) =>
	new Promise<boolean>((done) => {
		if (Platform.OS !== 'ios')
			return Alert.alert(title, message, [
				{ text: 'Cancel', style: 'cancel', onPress: () => done(false) },
				{ text: action, onPress: () => done(true) }
			], { onDismiss: () => done(false) });
		ActionSheetIOS.showActionSheetWithOptions(
			{ title, message, options: [action, 'Cancel'], cancelButtonIndex: 1, destructiveButtonIndex: destructive ? 0 : undefined },
			(i) => done(i === 0)
		);
	});
