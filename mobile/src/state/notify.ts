import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef } from 'react';
import { api } from '@/api/client';
import { errorText } from '@/api/error';
import { inbox } from './inbox';
import { prefs } from './prefs';
import { createStore } from './store';
import type { Alert, AlertKind } from '@web/inbox.ts';

// Notifications on this phone (docs/mobile.md, "Notifications"): the app's own while it runs, and through Expo's push
// service while it is closed, where the team turned that on. notify.android.ts has the banners Android gets instead.
export const notify = createStore({
	permission: 'undetermined' as `${Notifications.PermissionStatus}`,
	/** This phone's Expo push token, once Banda has it: alerts then also reach it while the app is closed. */
	push: '',
	pushError: ''
});

// Expo delivers a push only for a project it knows (the id in app.json).
const projectId = (Constants.expoConfig?.extra?.eas?.projectId as string | undefined) ?? '';

export async function checkPermission() {
	const { status } = await Notifications.getPermissionsAsync();
	notify.set({ permission: status });
	return status;
}

/** Gives the API this phone's token and the kinds it wants; again on every start, and when the kinds change. */
export async function subscribePush() {
	if (!prefs.get().notify) return stopPush().catch(() => {}); // turning them off may not have reached the API
	if (!inbox.get().expoPush || !projectId || notify.get().permission !== 'granted') return;
	try {
		const { data: endpoint } = await Notifications.getExpoPushTokenAsync({ projectId });
		prefs.set({ push: endpoint });
		await api.pushSubscribe({ endpoint, kinds: prefs.get().kinds });
		notify.set({ push: endpoint, pushError: '' });
	} catch (e) {
		notify.set({ push: '', pushError: errorText(e) });
	}
}

/** Turns notifications on, asking iOS the first time. False when iOS refuses: only its Settings app can allow them then. */
export async function turnOn() {
	const { status } = await Notifications.requestPermissionsAsync();
	notify.set({ permission: status });
	if (status !== 'granted') return false;
	prefs.set({ notify: true });
	await subscribePush();
	return true;
}

export async function turnOff() {
	prefs.set({ notify: false });
	notify.set({ push: '' });
	await Notifications.dismissAllNotificationsAsync();
	await stopPush();
}

/** Ends the pushes to this phone. Its address is kept until the API said so, to try again on the next start. */
async function stopPush() {
	const endpoint = prefs.get().push;
	if (!endpoint) return;
	await api.pushUnsubscribe({ endpoint });
	if (!prefs.get().notify) prefs.set({ push: '' });
}

export async function setKinds(kinds: AlertKind[]) {
	prefs.set({ kinds });
	await subscribePush();
}

/** Shows an alert, replacing an older one about the same page. A push for it has the same identifier, so only one of them stays. */
export async function show({ href, title, body, kind }: Alert) {
	const { notify: on, kinds } = prefs.get();
	if (!on || !kinds.includes(kind) || notify.get().permission !== 'granted') return;
	await Notifications.scheduleNotificationAsync({
		identifier: href,
		// Finished is news; the rest waits on me.
		content: { title, body, data: { href, kind }, sound: kind !== 'done', interruptionLevel: kind === 'done' ? 'passive' : 'active' },
		trigger: null
	}).catch(() => {});
}

/** Has the system show them while the app is open, too: a banner is enough there, and none for the page on screen. */
export const showExcept = (page: () => string) =>
	Notifications.setNotificationHandler({
		handleNotification: async ({ request }) => {
			const elsewhere = request.content.data?.href !== page();
			return { shouldShowBanner: elsewhere, shouldShowList: elsewhere, shouldPlaySound: false, shouldSetBadge: false };
		}
	});

/** Takes away the one about a page, or all of them. */
export const dismiss = (href?: string) => void (href ? Notifications.dismissNotificationAsync(href) : Notifications.dismissAllNotificationsAsync()).catch(() => {});

/** Opens what a tapped one is about, once the app is `ready` to. */
export function useTapped(ready: boolean, open: (href: string) => void) {
	const response = Notifications.useLastNotificationResponse();
	const opened = useRef('');
	useEffect(() => {
		if (!ready || !response) return;
		const { identifier, content } = response.notification.request;
		const key = `${identifier} ${response.notification.date}`;
		if (opened.current === key) return;
		opened.current = key;
		Notifications.clearLastNotificationResponse();
		if (typeof content.data?.href === 'string') open(content.data.href);
	}, [ready, response, open]);
}
