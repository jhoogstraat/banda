import { useRef, useSyncExternalStore } from 'react';

export type Store<T extends object> = {
	get: () => T;
	/** Merges into the state; nothing happens when every value is the same. */
	set: (change: Partial<T>) => void;
	subscribe: (on: () => void) => () => void;
};

/** A small external store. Values are replaced, never changed in place. */
export function createStore<T extends object>(initial: T): Store<T> {
	let state = initial;
	const subs = new Set<() => void>();
	return {
		get: () => state,
		set(change) {
			if ((Object.keys(change) as (keyof T)[]).every((k) => Object.is(state[k], change[k]))) return;
			state = { ...state, ...change };
			for (const on of [...subs]) on();
		},
		subscribe(on) {
			subs.add(on);
			return () => void subs.delete(on);
		}
	};
}

/**
 * Reads from a store: the component renders again when what `pick` returns changed (arrays and plain objects are
 * compared one level deep). A hook by name, not a method: the React Compiler would cache a call to `store.use()`.
 */
export function useStore<T extends object, R>(store: Pick<Store<T>, 'get' | 'subscribe'>, pick: (state: T) => R): R {
	'use no memo'; // getSnapshot must run `pick` on every check
	const last = useRef<{ value: R } | undefined>(undefined);
	return useSyncExternalStore(store.subscribe, () => {
		const value = pick(store.get());
		if (last.current && same(last.current.value, value)) return last.current.value;
		last.current = { value };
		return value;
	});
}

function same(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
	if (!plain(a) || !plain(b)) return false;
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]));
}

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
