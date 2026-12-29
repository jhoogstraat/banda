import { Linking } from 'react-native';
import { router, type Href, type useNavigationContainerRef } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { server } from '@/api/session';
import { covering, pageOf } from './pages';

/** Opens a page of Banda in the system's browser, which has the sign-in's cookie. Resolves when it is closed. */
export const openWeb = (path: string) => WebBrowser.openAuthSessionAsync(server() + path, null);

let navigation: ReturnType<typeof useNavigationContainerRef> | undefined;
/** The root layout's navigation, to see what is open. */
export const setNavigation = (ref: typeof navigation) => void (navigation = ref);

/** Closes the sheets in front: a page opened from one would be a sheet too, without a way back. They keep what was typed. */
function closeSheets() {
	// expo-router wraps the root layout's own stack.
	let state: { routes: { name: string; state?: object }[] } | undefined = navigation?.isReady() ? navigation.getRootState() : undefined;
	if (state?.routes[0]?.name === '__root') state = state.routes[0].state as typeof state;
	const n = covering(state?.routes.map((r) => r.name) ?? []);
	if (n > 0 && router.canDismiss()) router.dismiss(n);
}

/** Goes to a tab, or a page in one, from anywhere: what is open above the tabs closes. */
export function openTab(tab: Href) {
	if (router.canDismiss()) router.dismissAll();
	router.navigate(tab);
}

/** Closes what is open above the tabs, such as the new thread's page, and opens a page. */
export function openInstead(page: Href) {
	if (router.canDismiss()) router.dismissAll();
	router.push(page);
}

/** Opens a link: a page of this Banda in the app, one only its web has in the browser, anything else where it belongs. */
export async function openHref(href: string) {
	const own = server();
	const path = own && (href === own || href.startsWith(`${own}/`)) ? href.slice(own.length) || '/' : href;
	const page = path.startsWith('/') && pageOf(path);
	if (typeof page === 'string' && /^\/(threads|decisions|team|settings)$/.test(page)) openTab(page);
	else if (page) {
		closeSheets();
		router.push(page);
	} else if (path.startsWith('/')) await openWeb(path);
	else if (/^(https?|mailto):/i.test(href)) await Linking.openURL(href).catch(() => {});
}
