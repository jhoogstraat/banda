import type { AlertType } from 'react-native';
import { open } from './dialogs';

/** Asks before something that can't be undone, or that others will see. Resolves to true when they agree. */
export const confirm = (title: string, message: string, action: string, destructive = false) => new Promise<boolean>((done) => open({ is: 'confirm', title, message, action, destructive, done }));

/** Says something that no page has a place for. */
export const tell = (title: string, message: string) => open({ is: 'confirm', title, message, action: 'OK', alone: true, done: () => {} });

/** Asks for one line of text, starting with `text`, and does `then` with it unless it is empty. */
export const ask = (title: string, message: string | undefined, action: string, then: (text: string) => void, text = '', type: AlertType = 'plain-text') =>
	open({ is: 'ask', title, message, action, then, text, secret: type === 'secure-text' });
