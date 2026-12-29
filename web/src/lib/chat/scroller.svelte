<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { fly } from 'svelte/transition';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import Button from '#lib/ui/button.svelte';

	// A conversation: opens at its end and stays there while it grows, until the reader scrolls up or `show` goes elsewhere.
	let { ref = $bindable(null), onscroll, children }: { ref?: HTMLElement | null; onscroll?: () => void; children: Snippet } = $props();

	const NEAR = 200;
	let content: HTMLElement;
	let atEnd = $state(true);
	let left = false; // the reader scrolled up, away from the end
	let lastTop = 0;
	let hold: (() => void) | undefined; // scrolls to what `show` was asked for

	const near = () => ref!.scrollHeight - ref!.clientHeight - ref!.scrollTop <= NEAR;
	function toEnd(behavior?: ScrollBehavior) {
		left = false;
		ref!.scrollTo({ top: ref!.scrollHeight, behavior });
	}
	/** Goes to an item (its data-key) and holds it there while what is around it gets its real height, on screen for the first time. */
	export async function show(key: number, block: ScrollLogicalPosition) {
		await tick();
		const to = (hold = () => ref?.querySelector(`[data-key="${key}"]`)?.scrollIntoView({ block }));
		left = true;
		to();
		setTimeout(() => {
			if (hold !== to || !ref) return;
			hold = undefined;
			left = !near();
		}, 500);
	}
	function scrolled() {
		atEnd = near();
		// Only scrolling up means the reader left: following content that keeps growing also scrolls, and stays short of the end.
		if (atEnd) left = !!hold;
		else if (ref!.scrollTop < lastTop) left = true;
		lastTop = ref!.scrollTop;
		onscroll?.();
	}

	onMount(() => {
		const sized = new ResizeObserver(() => {
			hold?.();
			if (left) atEnd = near();
			else toEnd();
		});
		sized.observe(ref!);
		sized.observe(content);
		return () => sized.disconnect();
	});
</script>

<div class="relative flex min-h-0 flex-1 flex-col" role="log">
	<!-- svelte-ignore a11y_no_static_element_interactions: the reader scrolls, and the hold ends -->
	<div bind:this={ref} class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4" onscroll={scrolled} onwheel={() => (hold = undefined)} ontouchmove={() => (hold = undefined)}>
		<div bind:this={content} class="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4">{@render children()}</div>
	</div>
	{#if !atEnd}
		<div transition:fly={{ duration: 150, y: 10 }} class="absolute bottom-4 left-1/2 -translate-x-1/2">
			<Button variant="outline" size="icon" class="rounded-full bg-background shadow-sm" aria-label="Scroll to the latest message" onclick={() => toEnd('smooth')}><ArrowDownIcon /></Button>
		</div>
	{/if}
</div>
