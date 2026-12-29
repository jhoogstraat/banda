<script lang="ts" module>
	import type { KeyboardEventHandler, MouseEventHandler } from 'svelte/elements';

	/** What the button that opens a popover gets: spread it onto the button. */
	export type Opener = { popovertarget: string; onclick: MouseEventHandler<HTMLElement>; 'aria-expanded': boolean; 'aria-haspopup'?: 'menu'; onkeydown?: KeyboardEventHandler<HTMLElement>; onmousedown?: MouseEventHandler<HTMLElement> };
</script>

<script lang="ts">
	import { flushSync, type Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	// Something a button opens next to itself. The browser brings the top layer, Escape and closing on a click
	// elsewhere. The content is made when it opens.
	let {
		button,
		children,
		align = 'start',
		class: className = '',
		onopen,
		...rest
	}: {
		button: Snippet<[Opener]>;
		children: Snippet<[close: () => void]>;
		align?: 'start' | 'end';
		/** The content is there, but not painted yet. */
		onopen?: (el: HTMLElement) => void;
	} & Omit<HTMLAttributes<HTMLElement>, 'children'> = $props();

	const id = $props.id();
	let el: HTMLElement;
	let open = $state(false);

	const opener = () => document.querySelector<HTMLElement>(`[popovertarget="${id}"]`);

	// Below the button, or above it where there is more room. Not CSS anchors: Safari 18 has none.
	function place() {
		const by = opener()?.getBoundingClientRect();
		if (!by) return;
		const gap = 4;
		const edge = 8;
		const [above, below] = [by.top - gap - edge, innerHeight - by.bottom - gap - edge];
		const up = below < Math.min(el.scrollHeight, 320) && above > below;
		const left = align === 'end' ? by.right - el.offsetWidth : by.left;
		Object.assign(el.style, {
			left: `${Math.max(edge, Math.min(left, innerWidth - el.offsetWidth - edge))}px`,
			top: up ? 'auto' : `${by.bottom + gap}px`,
			bottom: up ? `${innerHeight - by.top + gap}px` : 'auto',
			maxHeight: `${up ? above : below}px`
		});
	}

	// Not left to the browser: once the click is done the content has its place and the focus, so no key typed next is lost.
	function onclick(e: MouseEvent) {
		e.preventDefault();
		if (!el.togglePopover()) return;
		place();
		onopen?.(el);
	}
</script>

<svelte:window onresize={() => open && place()} onscrollcapture={(e) => open && e.target !== el && place()} />

{@render button({ popovertarget: id, onclick, 'aria-expanded': open })}
<div
	bind:this={el}
	{id}
	popover="auto"
	class="fixed inset-auto max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg bg-popover text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 {className}"
	onbeforetoggle={(e) => {
		if (e.target !== el) return;
		if (e.newState === 'open') flushSync(() => (open = true));
		// The browser gives the focus back too, but not from a popover inside another one.
		else if (el.contains(document.activeElement)) opener()?.focus();
	}}
	ontoggle={(e) => e.target === el && e.newState === 'closed' && (open = false)}
	{...rest}
>
	{#if open}{@render children(() => el.hidePopover())}{/if}
</div>
