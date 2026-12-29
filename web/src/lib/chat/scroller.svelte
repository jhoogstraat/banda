<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { fly } from 'svelte/transition';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import { Button } from '#lib/components/ui/button/index.js';

	// A conversation: opens at its end and stays there while it grows, until the reader scrolls up.
	let { ref = $bindable(null), onscroll, children }: { ref?: HTMLElement | null; onscroll?: () => void; children: Snippet } = $props();

	const NEAR = 200;
	let content: HTMLElement;
	let atEnd = $state(true);
	let left = false; // the reader scrolled up, away from the end
	let lastTop = 0;

	const near = () => ref!.scrollHeight - ref!.clientHeight - ref!.scrollTop <= NEAR;
	function toEnd(behavior?: ScrollBehavior) {
		left = false;
		ref!.scrollTo({ top: ref!.scrollHeight, behavior });
	}
	function scrolled() {
		atEnd = near();
		// Only scrolling up means the reader left: following content that keeps growing also scrolls, and stays short of the end.
		if (atEnd) left = false;
		else if (ref!.scrollTop < lastTop) left = true;
		lastTop = ref!.scrollTop;
		onscroll?.();
	}

	onMount(() => {
		const sized = new ResizeObserver(() => (left ? (atEnd = near()) : toEnd()));
		sized.observe(ref!);
		sized.observe(content);
		return () => sized.disconnect();
	});
</script>

<div class="relative flex min-h-0 flex-1 flex-col" role="log">
	<div bind:this={ref} class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4" onscroll={scrolled}>
		<div bind:this={content} class="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4">{@render children()}</div>
	</div>
	{#if !atEnd}
		<div transition:fly={{ duration: 150, y: 10 }} class="absolute bottom-4 left-1/2 -translate-x-1/2">
			<Button variant="outline" size="icon" class="rounded-full bg-background shadow-sm" aria-label="Scroll to the latest message" onclick={() => toEnd('smooth')}><ArrowDownIcon /></Button>
		</div>
	{/if}
</div>
