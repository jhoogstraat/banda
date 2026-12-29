<script lang="ts" module>
	/** Something to pick. `text` is what typing finds it by; without it, it always shows. */
	export type Line = { key: string; text?: string; run: () => unknown };

	/** How well what was typed fits, 0 for not at all: every word must be in the text, in any order ("bob router" finds
	 *  bob's router thread), best at the start of a word, worst as letters spread over it ("gtt" for "Go to Team"). */
	function score(text: string, words: string[]) {
		const low = text.toLowerCase();
		let sum = 0;
		for (const w of words) {
			const at = low.indexOf(w);
			let i = 0;
			if (at < 0) for (const c of low) if (c === w[i]) i++;
			if (at < 0 && i < w.length) return 0;
			sum += at < 0 ? 0.1 : at === 0 || /\W/.test(low[at - 1]) || low.includes(` ${w}`) ? 3 : 1;
		}
		return sum;
	}
</script>

<script lang="ts" generics="L extends Line">
	import { tick, type Snippet } from 'svelte';
	import SearchIcon from '@lucide/svelte/icons/search';
	import Dialog from './dialog.svelte';

	// A dialog to pick one thing by typing: the command palette, a project for a new thread.
	let {
		title,
		placeholder,
		query = $bindable(''),
		groups,
		empty,
		line,
		onclose
	}: {
		title: string;
		placeholder: string;
		query?: string;
		groups: { heading: string; lines: L[]; error?: string }[];
		empty: string;
		line: Snippet<[L]>;
		onclose: () => void;
	} = $props();

	const id = $props.id();
	let at = $state(0);
	const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean));
	// Sorted within a group only, so the groups keep their order.
	const shown = $derived(
		groups
			.map((g) => {
				if (!words.length) return g;
				const fits = g.lines.map((l) => ({ l, n: l.text === undefined ? 1 : score(l.text, words) })).filter((x) => x.n);
				return { ...g, lines: fits.sort((a, b) => b.n - a.n).map((x) => x.l) };
			})
			.filter((g) => g.lines.length || g.error)
	);
	const lines = $derived(shown.flatMap((g) => g.lines));
	const current = $derived(lines[Math.min(at, lines.length - 1)]?.key);

	async function onkeydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
		if (e.key === 'Enter') pick(lines.find((l) => l.key === current));
		else if (to !== undefined && lines.length) at = (to + lines.length) % lines.length;
		else return;
		e.preventDefault();
		await tick();
		document.getElementById(`${id}-${current}`)?.scrollIntoView({ block: 'nearest' });
	}

	function pick(l?: L) {
		if (!l) return;
		onclose();
		l.run();
	}
</script>

<Dialog {title} bare {onclose} class="mt-[15dvh] mb-auto overflow-hidden sm:max-w-lg">
	<div class="m-1 mb-0 flex h-8 items-center gap-2 rounded-lg bg-input/30 px-2">
		<SearchIcon class="size-4 shrink-0 opacity-50" />
		<input
			bind:value={query}
			{placeholder}
			role="combobox"
			aria-label={placeholder}
			aria-expanded="true"
			aria-controls="{id}-list"
			aria-activedescendant={current && `${id}-${current}`}
			autocomplete="off"
			spellcheck="false"
			class="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
			oninput={() => (at = 0)}
			{onkeydown}
		/>
	</div>
	<div id="{id}-list" role="listbox" aria-label={title} class="max-h-[60dvh] scroll-py-1 overflow-y-auto">
		{#each shown as g (g.heading)}
			<div role="group" aria-label={g.heading} class="p-1">
				<p class="px-2 py-1.5 text-xs font-medium text-muted-foreground">{g.heading}</p>
				{#if g.error}<p role="alert" class="px-2 py-1 text-xs text-destructive">{g.error}</p>{/if}
				{#each g.lines as l (l.key)}
					<!-- svelte-ignore a11y_click_events_have_key_events (the field handles the keys) -->
					<div
						id="{id}-{l.key}"
						role="option"
						tabindex="-1"
						aria-selected={l.key === current}
						class="flex cursor-default items-center gap-2 rounded-lg px-2 py-1.5 select-none aria-selected:bg-muted pointer-coarse:py-2.5 [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
						onpointermove={() => (at = lines.indexOf(l))}
						onclick={() => pick(l)}
					>
						{@render line(l)}
					</div>
				{/each}
			</div>
		{:else}
			<p class="py-6 text-center">{empty}</p>
		{/each}
	</div>
</Dialog>
