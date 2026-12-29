<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
	import CheckIcon from '@lucide/svelte/icons/check';

	// An item of a Menu. `picked`: one of a choice, checked or not. `on`: a switch, which leaves the menu open.
	let {
		picked,
		on,
		stay = on !== undefined,
		keys,
		class: className = '',
		onclick,
		children,
		...rest
	}: {
		picked?: boolean;
		on?: boolean;
		/** Leaves the menu open. */
		stay?: boolean;
		/** Its shortcut. */
		keys?: string;
		href?: string;
		onclick?: (e: MouseEvent) => unknown;
		children: Snippet;
	} & Omit<HTMLButtonAttributes & HTMLAnchorAttributes, 'onclick' | 'children' | 'type'> = $props();

	const role = $derived(picked !== undefined ? 'menuitemradio' : on !== undefined ? 'menuitemcheckbox' : 'menuitem');
</script>

<svelte:element
	this={rest.href ? 'a' : 'button'}
	type={rest.href ? undefined : 'button'}
	{role}
	tabindex="-1"
	aria-checked={picked ?? on}
	class="flex w-full cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm outline-none select-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:pointer-events-none disabled:opacity-50 pointer-coarse:py-2 [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 {className}"
	onpointermove={(e: PointerEvent & { currentTarget: HTMLElement }) => e.pointerType === 'mouse' && document.activeElement !== e.currentTarget && e.currentTarget.focus()}
	onclick={(e: MouseEvent & { currentTarget: HTMLElement }) => {
		if (!stay) e.currentTarget.closest<HTMLElement>('[role=menu]')?.hidePopover();
		onclick?.(e);
	}}
	{...rest}
>
	{@render children()}
	{#if picked}<CheckIcon class="ml-auto" />{/if}
	{#if keys}<span class="ml-auto text-xs tracking-widest text-muted-foreground">{keys}</span>{/if}
	{#if on !== undefined}
		<span aria-hidden="true" class="ml-auto flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors {on ? 'bg-primary' : 'bg-input'}">
			<span class="size-3 rounded-full bg-background shadow transition-transform {on ? 'translate-x-3' : ''}"></span>
		</span>
	{/if}
</svelte:element>
