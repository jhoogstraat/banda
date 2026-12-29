// Shared with the mobile app, whose state/stream.ts says when it wakes.

/**
 * Keeps a server stream open until `signal` aborts: runs it again 1 s after it ends or fails. `down` hears that the
 * stream is gone, until `run` gets something again. `waking` is given a function that restarts the stream at once, for
 * an app whose sockets may have died without a word, and returns how to stop listening for that.
 */
export async function keepOpen(signal: AbortSignal, run: (signal: AbortSignal) => Promise<void>, down?: () => void, waking?: (restart: () => void) => () => void) {
	let restart = () => {};
	const stop = () => restart();
	const deaf = waking?.(stop);
	signal.addEventListener('abort', stop);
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
		if (signal.aborted) break;
		down?.();
		await Promise.race([woken, new Promise((r) => setTimeout(r, 1000))]);
	}
	signal.removeEventListener('abort', stop);
	deaf?.();
}
