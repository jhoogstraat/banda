import { AppState } from 'react-native';

/** Whether the app is on screen now. */
export const onScreen = () => AppState.currentState === 'active';

/**
 * Keeps a server stream open until `signal` aborts: runs it again 1 s after it ends or fails, and at once when the app
 * comes back to the screen, since iOS cuts the sockets of a suspended app without telling it.
 * `down` hears that the stream is gone, until `run` gets something again.
 */
export async function keepOpen(signal: AbortSignal, run: (signal: AbortSignal) => Promise<void>, down?: () => void) {
	let restart = () => {};
	let away = 0;
	const sub = AppState.addEventListener('change', (s) => {
		if (s === 'background') away = Date.now();
		// A glance at another app keeps the sockets; anything longer may not have.
		else if (s === 'active' && away && Date.now() - away > 5000) restart();
		if (s === 'active') away = 0;
	});
	const stop = () => restart();
	signal.addEventListener('abort', stop);
	try {
		while (!signal.aborted) {
			const attempt = new AbortController();
			const woken = new Promise<void>((done) => {
				restart = () => {
					attempt.abort();
					done();
				};
			});
			try {
				await Promise.race([run(attempt.signal), woken]);
			} catch {
				// Said by `down`; the next attempt tells whether it still fails.
			}
			attempt.abort();
			if (signal.aborted) return;
			down?.();
			await Promise.race([woken, new Promise((r) => setTimeout(r, 1000))]);
		}
	} finally {
		signal.removeEventListener('abort', stop);
		sub.remove();
	}
}
