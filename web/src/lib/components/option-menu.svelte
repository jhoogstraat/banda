<script lang="ts">
	import type { Component } from 'svelte';
	import Chip from '#lib/chat/chip.svelte';
	import MenuItem from '#lib/ui/menu-item.svelte';
	import Menu from '#lib/ui/menu.svelte';

	// A composer toolbar chip that picks one of a few values (model, effort). An option is its value, or [value, text].
	let { value = $bindable(), options, icon: Icon, label }: { value: string; options: readonly (string | readonly [string, string])[]; icon: Component; label: string } = $props();
	const lines = $derived(options.map((o) => (typeof o === 'string' ? ([o, o] as const) : o)));
	const shown = $derived(lines.find(([v]) => v === value)?.[1] ?? value);
</script>

<Menu class="w-48">
	{#snippet button(opener)}<Chip {...opener} aria-label="{label}: {shown}"><Icon /> {shown}</Chip>{/snippet}
	<p class="px-1.5 py-1 text-xs font-medium text-muted-foreground">{label}</p>
	{#each lines as [v, text] (v)}<MenuItem picked={v === value} onclick={() => (value = v)}>{text}</MenuItem>{/each}
</Menu>
