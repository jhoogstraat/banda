<script lang="ts">
	import type { Snippet } from 'svelte';
	import SettingsHeading from './settings-heading.svelte';

	// One section of Settings: `id` is its place in the page's nav, `label` its name where that says more than the title.
	let { id, title, label = title, note, error, children }: { id: string; title: string; label?: string; note?: string; error?: string; children: Snippet } = $props();
</script>

<section {id} aria-label={label} class="scroll-mt-4">
	<SettingsHeading {title} {note} {error} />
	{@render children()}
</section>
