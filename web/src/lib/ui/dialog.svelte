<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import type { HTMLDialogAttributes } from 'svelte/elements';
	import XIcon from '@lucide/svelte/icons/x';
	import { cn } from 'cn';
	import Button from './button.svelte';

	// Modal while it is mounted: `{#if asked}<Dialog onclose={() => (asked = false)} …>{/if}`, so what is in it starts afresh.
	// The browser keeps the focus in and closes it on Escape.
	let {
		title,
		note,
		bare = false,
		onclose,
		class: className = 'sm:max-w-lg',
		children,
		footer,
		...rest
	}: {
		title: string;
		/** What it does, under the title. */
		note?: string | Snippet;
		/** Only what is in it: no title to see, no padding, no close button. */
		bare?: boolean;
		onclose: () => void;
		children?: Snippet;
		footer?: Snippet;
	} & Omit<HTMLDialogAttributes, 'title' | 'onclose' | 'children'> = $props();

	const id = $props.id();
	let el: HTMLDialogElement;
	let outside = false; // the press began on the backdrop, not in a text being selected

	onMount(() => {
		const from = document.activeElement as HTMLElement | null;
		el.autofocus = !!rest.autofocus; // Svelte keeps the attribute to itself; without it the first field gets the focus
		el.showModal();
		return () => from?.focus();
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions: Escape closes it -->
<dialog
	bind:this={el}
	aria-label={title}
	aria-describedby={note ? `${id}-note` : undefined}
	class={cn(
		'fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] overflow-y-auto rounded-xl bg-popover text-sm text-popover-foreground ring-1 ring-foreground/10 outline-none backdrop:bg-black/50',
		className
	)}
	onclose={() => onclose()}
	onpointerdown={(e) => (outside = e.target === el)}
	onclick={(e) => outside && e.target === el && el.close()}
	{...rest}
>
	{#if bare}
		{@render children?.()}
	{:else}
		<div class="flex h-full flex-col gap-4 p-4">
			<div class="flex flex-col gap-2 pr-8">
				<h2 class="text-base leading-none font-medium">{title}</h2>
				{#if note}<p id="{id}-note" class="text-muted-foreground">{#if typeof note === 'string'}{note}{:else}{@render note()}{/if}</p>{/if}
			</div>
			{@render children?.()}
			{#if footer}<div class="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">{@render footer()}</div>{/if}
		</div>
		<Button variant="ghost" size="icon-sm" class="absolute top-2 right-2" aria-label="Close" onclick={() => el.close()}><XIcon /></Button>
	{/if}
</dialog>
