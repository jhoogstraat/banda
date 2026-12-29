import { AppState } from 'react-native';
import { keepOpen as keep } from '@web/stream.ts';

/** Whether the app is on screen now. */
export const onScreen = () => AppState.currentState === 'active';

/** The web's keepOpen, which also restarts when the app comes back to the screen: iOS cuts the sockets of a suspended app without telling it. */
export const keepOpen = (signal: AbortSignal, run: (signal: AbortSignal) => Promise<void>, down?: () => void) =>
	keep(signal, run, down, (restart) => {
		let away = 0;
		const sub = AppState.addEventListener('change', (s) => {
			if (s === 'background') away = Date.now();
			// A glance at another app keeps the sockets; anything longer may not have.
			else if (s === 'active' && away && Date.now() - away > 5000) restart();
			if (s === 'active') away = 0;
		});
		return () => sub.remove();
	});
