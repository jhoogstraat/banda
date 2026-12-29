<script lang="ts">
	import { mentions } from '#lib/compose.js';
	import { threads } from '#lib/threads.svelte.js';

	let { text }: { text: string } = $props();

	const parts = $derived(mentions(text, threads.users.map((u) => u.name))); // every second is a mention
</script>

{#each parts as p, i}{#if i % 2}<span class="rounded bg-primary/15 px-0.5 font-medium text-primary highlighter:bg-foreground/10 highlighter:font-semibold highlighter:text-foreground">{p}</span>{:else}{p}{/if}{/each}
