import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { errorText } from '@/api/client';
import { haptic } from './haptics';

/** Says whether the calling page is still the one in front: what a slow call opens or closes afterwards is else some other page. */
export function useHere() {
	const here = useRef(false);
	useFocusEffect(
		useCallback(() => {
			here.current = true;
			return () => void (here.current = false);
		}, [])
	);
	return useCallback(() => here.current, []);
}

/** Runs a page's one call: busy meanwhile, `then` where to go if the page is still there, and what it failed with. */
export function useSubmit() {
	const here = useHere();
	const going = useRef(false); // two taps can come before the next render
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	async function submit<T>(call: () => Promise<T>, then?: (result: T) => void) {
		if (going.current) return;
		going.current = true;
		setBusy(true);
		setError('');
		try {
			const result = await call();
			haptic.done();
			if (here()) then?.(result);
		} catch (e) {
			setError(errorText(e));
			haptic.failed();
			if (!here()) Alert.alert('That didn’t work', errorText(e)); // the page that would show it is gone
		} finally {
			going.current = false;
			setBusy(false);
		}
	}
	return { busy, error, setError, submit };
}
