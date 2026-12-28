// Shows web push alerts (internal/api/push.go) and opens their page on a click, also for the alerts the page shows
// (notify in lib/threads.svelte.ts). No fetch handler: Banda works online only, and caches nothing here.
import { show } from '../lib/show.ts';

const sw = self as unknown as ServiceWorkerGlobalScope;

type Message = { title: string; body: string; href: string };

// Only Banda's own pages.
const own = (href: unknown) => (typeof href === 'string' && new URL(href, sw.location.origin).origin === sw.location.origin ? href : '/');

sw.addEventListener('push', (e) => {
	const m: Message = e.data?.json() ?? { title: 'Banda', body: '', href: '/' };
	const href = own(m.href);
	e.waitUntil(
		(async () => {
			await show(sw.registration, { ...m, href });
			// Someone looks at its page already. Always shown first: WebKit drops subscriptions whose pushes show nothing.
			const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			if (windows.some((c) => c.focused && new URL(c.url).pathname === href))
				for (const n of await sw.registration.getNotifications({ tag: href })) n.close();
		})()
	);
});

sw.addEventListener('notificationclick', (e) => {
	e.notification.close();
	const href = own(e.notification.data?.href);
	e.waitUntil(
		(async () => {
			// An open Banda goes there, keeping its streams; else a new one.
			const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const c = windows.find((c) => new URL(c.url).pathname === href) ?? windows[0];
			if (!c) return void (await sw.clients.openWindow(href));
			c.postMessage({ href });
			await c.focus();
		})()
	);
});
