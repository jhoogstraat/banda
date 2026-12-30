import { AppState } from 'react-native';
import { prefs } from './prefs';
import { createStore } from './store';
import type { Alert, AlertKind } from '@web/inbox.ts';

// On Android alerts are banners of the app's own (features/notifications/banner.android.tsx), so only while it is on
// screen: Expo Go has no pushes there, and one of the system's notifications closes it with an error when it is tapped.
export const notify = createStore({ permission: 'granted' as 'granted' | 'denied' | 'undetermined', push: '', pushError: '', alert: undefined as Alert | undefined });

export const checkPermission = async () => notify.get().permission;
export async function subscribePush() {}
export async function turnOn() {
	prefs.set({ notify: true });
	return true;
}
export async function turnOff() {
	prefs.set({ notify: false });
	dismiss();
}
export const setKinds = async (kinds: AlertKind[]) => prefs.set({ kinds });

let page = () => '';
export const showExcept = (now: typeof page) => void (page = now);

/** Shows an alert in place of the one before. */
export async function show(alert: Alert) {
	const { notify: on, kinds } = prefs.get();
	if (on && kinds.includes(alert.kind) && alert.href !== page() && AppState.currentState === 'active') notify.set({ alert });
}

export const dismiss = (href?: string) => (!href || notify.get().alert?.href === href) && notify.set({ alert: undefined });
export function useTapped(_ready: boolean, _open: (href: string) => void) {} // the banner opens it
