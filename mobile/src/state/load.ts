import { errorText } from '../api/error.ts';
import { createStore } from './store.ts';

/** Something loaded from the API, to share between pages. The latest load wins: an earlier one can answer last, with what was there before. */
export function resource<T>(fetch: (signal: AbortSignal) => Promise<T>) {
	const { get, set, subscribe } = createStore<{ data?: T; error: string }>({ data: undefined, error: '' });
	let ctrl = new AbortController();
	return {
		get,
		subscribe,
		/** Changes what is there, by what arrived some other way. */
		set: (change: (data?: T) => T | undefined) => set({ data: change(get().data) }),
		async load() {
			ctrl.abort();
			const { signal } = (ctrl = new AbortController());
			set({ error: '' }); // it says how this load went, not the last one
			try {
				const data = await fetch(signal);
				if (!signal.aborted) set({ data, error: '' });
			} catch (e) {
				if (!signal.aborted) set({ error: errorText(e) });
			}
		},
		/** Forgets it, and what is on its way. */
		clear() {
			ctrl.abort();
			set({ data: undefined, error: '' });
		}
	};
}

export type Resource<T> = ReturnType<typeof resource<T>>;
