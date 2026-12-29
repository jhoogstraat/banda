<script lang="ts">
	import { shortcuts } from '#lib/shortcuts.svelte.js';
	import Dialog from '#lib/ui/dialog.svelte';

	let { onclose }: { onclose: () => void } = $props();
</script>

<Dialog title="Keyboard shortcuts" {onclose} class="sm:max-w-sm">
	<dl class="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
		{#each shortcuts as [keys, what] (keys)}
			<dt><kbd class="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{keys}</kbd></dt>
			<dd class="text-muted-foreground">{what}</dd>
		{/each}
	</dl>
</Dialog>
