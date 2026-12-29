import { useCallback, useEffect, useMemo } from 'react';
import { useFocusEffect } from 'expo-router';
import { resource, type Resource } from './load';
import { useStore } from './store';

/** Something shared, asked afresh whenever a page that shows it comes to the front. */
export function useResource<T>(r: Resource<T>) {
	useFocusEffect(useCallback(() => void r.load(), [r]));
	return { ...useStore(r, (s) => s), reload: r.load };
}

/** What a page loads for itself, again when `deps` change. */
export function useLoad<T>(fetch: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
	'use no memo'; // the deps are the caller's
	const r = useMemo(() => resource(fetch), deps);
	useEffect(() => r.clear, [r]);
	return useResource(r);
}
