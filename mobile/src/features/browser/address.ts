// What the preview's web view may open, what its address field says, and what is behind its page.

/** The path in the previewed app, or the whole URL once a link left it. */
export function addressOf(url: string, origin: string) {
	if (!inside(url, origin)) return url;
	const { pathname, search, hash, searchParams } = new URL(url);
	// PreviewOpen's link, on its way to the page (internal/api/preview.go): its token is nothing to show.
	if (pathname === '/__banda/open') return searchParams.get('path') ?? '/';
	return pathname + search + hash;
}

export const inside = (url: string, origin: string) => !!origin && (url === origin || url.startsWith(origin + '/'));

/** The previewed app isn't trusted: it stays on the web, and can't open this app or another by its scheme. */
export const allowed = (url: string) => /^(https?|about|blob|data):/i.test(url);

/**
 * Whether a page without a background of its own gets a black one, as in a browser, by the `schemes` it supports. The web
 * view is transparent and leaves this to us.
 */
export const darkCanvas = (schemes: string, dark: boolean) => /\bdark\b/.test(schemes) && (dark || !/\blight\b/.test(schemes));
