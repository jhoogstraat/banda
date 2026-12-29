import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { caller, type CallOptions, type CallState } from '@/state/call';
import { haptic } from './haptics';

/**
 * Runs a page's calls one at a time: whether one runs (`running` says which, by its key) and what the last one failed with.
 * `after` runs behind each, worked or not, e.g. to load what it changed again; the call is busy until then.
 */
export function useCall(after?: () => unknown) {
	// What a slow call opens or closes afterwards is else some other page.
	const here = useRef(false);
	useFocusEffect(
		useCallback(() => {
			here.current = true;
			return () => void (here.current = false);
		}, [])
	);
	const [{ running, error }, setState] = useState<CallState>({ error: '' });
	const [take] = useState(() => caller(setState));

	/** True when it worked. `then`: where to go, if the page is still in front. */
	async function run<T>(call: () => Promise<T>, { then, ...how }: CallOptions & { then?: (result: T) => void } = {}) {
		const end = await take(async () => {
			try {
				return await call();
			} finally {
				await after?.();
			}
		}, how);
		if (!end) return false;
		if ('error' in end) {
			haptic.failed();
			if (!here.current) Alert.alert('That didn’t work', end.error); // the page that would show it is gone
			return false;
		}
		if (end.result !== false) haptic.done(); // false: they changed their mind
		if (here.current) then?.(end.result);
		return true;
	}
	return { busy: running !== undefined, running, error, setError: (error: string) => setState({ running, error }), run };
}
