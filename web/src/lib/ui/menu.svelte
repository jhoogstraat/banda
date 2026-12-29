<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import Popover from './popover.svelte';

	// A button's menu of MenuItems. Arrows, Home and End move, letters jump to what starts with them.
	let { button, class: className = 'w-56', ...rest }: ComponentProps<typeof Popover> = $props();

	// On the button, the arrows open it.
	function arrow(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		e.preventDefault();
		e.currentTarget.click();
	}

	// Pressing the button of an open menu would take the focus out of it, which closes it, and the click would open it again.
	const stay = (e: MouseEvent) => e.preventDefault();

	let typed = '';
	let typedAt = 0;

	function onkeydown(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		if (e.key === 'Escape' || e.key === 'Tab') return;
		e.stopPropagation(); // not one of the page's shortcuts
		if ((e.target as HTMLElement).matches('input') || e.metaKey || e.ctrlKey || e.altKey) return;
		const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^=menuitem]:not(:disabled)')];
		const at = items.indexOf(document.activeElement as HTMLElement);
		let to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
		if (to === undefined && e.key.length === 1 && (e.key !== ' ' || typed)) {
			typed = e.timeStamp - typedAt < 700 ? typed + e.key.toLowerCase() : e.key.toLowerCase();
			typedAt = e.timeStamp;
			const from = typed.length > 1 ? at : at + 1; // the same letter again goes on to the next
			const next = [...items.slice(from), ...items.slice(0, from)].find((i) => i.textContent!.trim().toLowerCase().startsWith(typed));
			if (next) to = items.indexOf(next);
			else if (e.key !== ' ') return;
		}
		if (to === undefined) return;
		e.preventDefault();
		items.at(to % items.length)?.focus();
	}
</script>

<Popover
	{...rest}
	role="menu"
	class="min-w-32 p-1 {className}"
	{onkeydown}
	onopen={(el) => (el.querySelector<HTMLElement>('[aria-checked=true][role=menuitemradio]') ?? el.querySelector<HTMLElement>('[role^=menuitem]:not(:disabled)'))?.focus()}
	onfocusout={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node) && e.currentTarget.hidePopover()}
>
	{#snippet button(opener)}{@render button({ ...opener, 'aria-haspopup': 'menu', onkeydown: arrow, onmousedown: stay })}{/snippet}
</Popover>
