<script lang="ts">
	import LoaderIcon from '@lucide/svelte/icons/loader';
	import type { TerminalTarget } from '#lib/gen/banda/v1/banda_pb.js';

	// The terminal, whose emulator (a third of the app) loads with the first one opened.
	let { kind }: { kind: TerminalTarget['kind'] } = $props();
	const emulator = import('./xterm.svelte');
</script>

{#await emulator}
	<div class="flex h-full items-center justify-center bg-[#0a0a0a] text-white"><LoaderIcon class="size-4 animate-spin" /></div>
{:then { default: Xterm }}
	<Xterm {kind} />
{:catch}
	<p class="p-4 text-sm text-destructive">Couldn’t load the terminal. Reload the page.</p>
{/await}
