import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { resource, type Resource } from './load';
import { useStore } from './store';

/** Something shared, asked afresh whenever a page that shows it comes to the front, and when `deps` change. */
export function useResource<T>(r: Resource<T>, deps: unknown[] = []) {
	'use no memo'; // the deps are the caller's
	useFocusEffect(useCallback(() => void r.load(), [r, ...deps]));
	return { ...useStore(r, (s) => s), reload: r.load, set: r.set };
}

/** What a page loads for itself. What was there stays until the next answer: a page about something else needs a `key`. */
export function useLoad<T>(fetch: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
	const latest = useRef(fetch);
	useEffect(() => void (latest.current = fetch));
	const [r] = useState(() => resource((signal) => latest.current(signal)));
	useEffect(() => r.clear, [r]);
	return useResource(r, deps);
}

/** Waits for the typing to pause, before a load asks. */
export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
