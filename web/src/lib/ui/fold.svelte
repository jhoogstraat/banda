<script lang="ts">
	import type { Snippet } from 'svelte';

	// A line that unfolds what is under it, which is only made then.
	let {
		open = $bindable(false),
		head,
		children,
		class: className = '',
		line = 'flex w-full items-center gap-2 rounded-md px-2 py-1 text-xs enabled:hover:bg-muted/50 pointer-coarse:py-2',
		body = 'ml-4 border-l pl-2',
		disabled = false
	}: { open?: boolean; head: Snippet<[open: boolean]>; children: Snippet; class?: string; line?: string; body?: string; disabled?: boolean } = $props();
</script>

<div class={className}>
	<button type="button" class="text-left {line}" aria-expanded={open} {disabled} onclick={() => (open = !open)}>{@render head(open)}</button>
	{#if open}<div class={body}>{@render children()}</div>{/if}
</div>
