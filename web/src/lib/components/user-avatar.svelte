<script lang="ts">
	import { hue, initials } from '#lib/format.js';

	let { name, src = '', class: className = 'size-6' }: { name: string; /** Their picture. */ src?: string; class?: string } = $props();
	let broken = $state(false);
</script>

{#if src && !broken}
	<img {src} alt="" class="shrink-0 rounded-full object-cover {className}" onerror={() => (broken = true)} />
{:else}
	<span
		class="inline-flex shrink-0 items-center justify-center rounded-full text-[10px] font-medium text-foreground select-none {className}"
		style="background-color: oklch(0.6 0.12 {hue(name)} / 0.3)"
		title={name}>{initials(name)}</span
	>
{/if}
