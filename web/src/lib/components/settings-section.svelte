<script lang="ts">
	import type { Snippet } from 'svelte';
	import { sections, type SectionId } from '#lib/sections.js';

	// One section of Settings: `id` is its place in the page's nav and in the table, `label` its name where that says more than the title.
	let { id, label, error, children }: { id: SectionId | 'shortcuts'; label?: string; error?: string; children: Snippet } = $props();
	const { title, note } = $derived(id === 'shortcuts' ? { title: 'Keyboard shortcuts', note: 'Never while typing; ? shows them anywhere.' } : sections[id]);
</script>

<section {id} aria-label={label ?? title} class="scroll-mt-4">
	<h3 class="text-sm font-medium">{title}</h3>
	{#if note}<p class="text-xs text-muted-foreground">{note}</p>{/if}
	{#if error}<p class="mt-3 text-sm text-destructive" role="alert">{error}</p>{/if}
	<div class="mt-3">{@render children()}</div>
</section>
