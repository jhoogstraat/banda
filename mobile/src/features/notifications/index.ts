import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Crypto from 'expo-crypto';
import { usePathname, useRootNavigationState } from 'expo-router';
import { api } from '@/api/client';
import { inbox, onAlert } from '@/state/inbox';
import { openHref } from '@/state/links';
import { checkPermission, dismiss, show, showExcept, subscribePush, useTapped } from '@/state/notify';
import { useStore } from '@/state/store';

// The web's path of the page on screen: a thread's tools are part of its page there.
let page = '';
const webPath = (path: string) => path.replace(/^(\/t\/[^/]+)\/.*$/, '$1');

showExcept(() => page);

const tab = Crypto.randomUUID();
let reported = 0;
const report = (path: string) => api.reportActive({ tab, path }).catch(() => {});

/** A touch: the API hears that someone uses this page, at most every 15 s, and holds alerts for it. */
export function used() {
	if (!page || Date.now() - reported < 15_000) return;
	reported = Date.now();
	report(page);
}

/** While signed in: shows alerts, opens what a tapped one is about, and tells the API which page is in use. */
export function useNotifications() {
	const path = webPath(usePathname());
	const expoPush = useStore(inbox, (s) => s.expoPush);
	const ready = !!useRootNavigationState()?.key;
	useTapped(ready, openHref);

	useEffect(() => onAlert(show), []);
	useEffect(() => {
		checkPermission().then(subscribePush);
	}, [expoPush]);

	useEffect(() => {
		page = path;
		reported = 0;
		used();
		// Reading the page answers its notification.
		dismiss(path);
	}, [path]);
	useEffect(() => {
		const sub = AppState.addEventListener('change', (s) => {
			reported = 0;
			if (s === 'active') {
				checkPermission(); // iOS's Settings app may have changed it
				used();
			} else if (s === 'background') report('');
		});
		return () => {
			sub.remove();
			page = '';
		};
	}, []);
}
