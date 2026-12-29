<script lang="ts">
	// The app's one tooltip: shows the `data-tip` (and `data-keys`, a shortcut) of what the mouse rests on or the keyboard
	// reaches. It repeats the name the element has already, so it is hidden from screen readers.
	let el: HTMLElement;
	let tip = $state({ text: '', keys: '' });
	let over: HTMLElement | null = null;
	let timer: ReturnType<typeof setTimeout>;

	function show(target: EventTarget | null, wait: number) {
		const to = (target as Element | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
		if (to === over) return;
		over = to;
		clearTimeout(timer);
		el.hidePopover();
		if (to) timer = setTimeout(() => place(to), wait);
	}

	function place(to: HTMLElement) {
		if (!to.isConnected) return;
		tip = { text: to.dataset.tip!, keys: to.dataset.keys ?? '' };
		el.showPopover();
		requestAnimationFrame(() => {
			const by = to.getBoundingClientRect();
			const left = by.left + by.width / 2 - el.offsetWidth / 2;
			const above = by.top - el.offsetHeight - 6;
			el.style.left = `${Math.max(4, Math.min(left, innerWidth - el.offsetWidth - 4))}px`;
			el.style.top = `${above > 4 ? above : by.bottom + 6}px`;
		});
	}
</script>

<svelte:document
	onpointerover={(e) => e.pointerType === 'mouse' && show(e.target, 300)}
	onpointerdown={() => show(null, 0)}
	onfocusin={(e) => (e.target as Element).matches(':focus-visible') && show(e.target, 0)}
	onfocusout={() => show(null, 0)}
	onkeydown={() => show(null, 0)}
/>

<div bind:this={el} popover="manual" aria-hidden="true" class="pointer-events-none fixed inset-auto max-w-xs rounded-md bg-foreground px-3 py-1.5 text-xs text-background">
	{tip.text}{#if tip.keys}<kbd class="ml-2 font-mono opacity-60">{tip.keys}</kbd>{/if}
</div>
