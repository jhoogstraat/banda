// Shows an alert as a notification, for both the page (notify in threads.svelte.ts) and the service worker, which get
// the same alert when Banda is open: the second replaces the first silently. Anything newer about the same page
// replaces it too but alerts again, which a tag alone doesn't.
export async function show(reg: ServiceWorkerRegistration, { title, body, href }: { title: string; body: string; href: string }) {
	const same = (await reg.getNotifications({ tag: href })).find((n) => n.title === title && Date.now() - (n.data?.at ?? 0) < 60_000);
	const options: NotificationOptions & { renotify: boolean } = {
		body,
		tag: href,
		data: { href, at: same?.data.at ?? Date.now() },
		icon: '/icon-192.png',
		renotify: !same
	};
	await reg.showNotification(title, options);
}
