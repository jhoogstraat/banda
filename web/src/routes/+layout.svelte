<script lang="ts">
	import ConfirmDialog from '#lib/components/confirm-dialog.svelte';
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { page } from '$app/state';
	import { ModeWatcher, mode, theme } from 'mode-watcher';
	import CommandPalette from '#lib/components/command-palette.svelte';
	import ShortcutsDialog from '#lib/components/shortcuts-dialog.svelte';
	import Sidebar from '#lib/components/sidebar.svelte';
	import Tooltips from '#lib/ui/tooltips.svelte';
	import { onkeydown, ui } from '#lib/shortcuts.svelte.js';
	import { attention, loadPeople, reportActivity, reportPage, threads, watchInbox } from '#lib/threads.svelte.js';
	import { afterNavigate } from '$app/navigation';
	import { themeOf } from '#lib/themes.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// The sign-in page shows without a session: no sidebar, no calls that need one. /app is a step of the phone app's sign-in.
	const bare = $derived(['/signin', '/app'].includes(page.url.pathname));

	$effect(() => {
		if (bare) return;
		const ctrl = new AbortController();
		// Until it loads, the app doesn't know who is signed in (and so who owns what): retry.
		let retry: ReturnType<typeof setTimeout>;
		const load = () => loadPeople().catch(() => (retry = setTimeout(load, 2000)));
		load();
		watchInbox(ctrl.signal);
		reportActivity(ctrl.signal);
		const timer = setInterval(() => (threads.now = Date.now()), 30_000);
		return () => {
			ctrl.abort();
			clearTimeout(retry);
			clearInterval(timer);
		};
	});
	afterNavigate(() => void reportPage());
	const count = $derived(attention());
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<!-- Here, not through ModeWatcher's themeColors: its meta tag doesn't follow a change of theme in light mode. -->
	<meta name="theme-color" content={themeOf(theme.current).colors[mode.current ?? 'dark']} />
	<title>{count ? `(${count}) ` : ''}{ui.title ? `${ui.title} · ` : ''}Banda</title>
</svelte:head>

<svelte:window {onkeydown} />

<!-- The mode (System, Light or Dark) and the theme are chosen in Settings, per browser; app.html applies them before the app loads. -->
<ModeWatcher />

{#if bare}
	{@render children()}
{:else}
	<div class="flex h-dvh w-full">
		<Sidebar />
		<main class="relative flex min-w-0 flex-1 overflow-hidden bg-background">
			{#key page.url.pathname}
				{@render children()}
			{/key}
		</main>
	</div>
	{#if ui.palette}<CommandPalette onclose={() => (ui.palette = false)} />{/if}
	{#if ui.help}<ShortcutsDialog onclose={() => (ui.help = false)} />{/if}
	<ConfirmDialog />
	<Tooltips />
{/if}
