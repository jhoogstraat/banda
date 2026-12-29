<script lang="ts" generics="T extends string">
	import type { Snippet } from 'svelte';

	// A row of tabs. Each shows the element with the id `<tabs' id>-<tab>`, which the caller gives role="tabpanel".
	let {
		id,
		tabs,
		value = $bindable(),
		label,
		line = false,
		content,
		end
	}: {
		id: string;
		tabs: { value: T; text: string }[];
		value: T;
		label?: string;
		/** Underlined, over the full width. */
		line?: boolean;
		/** A tab's content, where it is more than its text. */
		content?: Snippet<[{ value: T; text: string }]>;
		/** After the last tab. */
		end?: Snippet;
	} = $props();

	function onkeydown(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		const at = tabs.findIndex((t) => t.value === value);
		const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		value = tabs.at(to % tabs.length)!.value;
		document.getElementById(`${id}-tab-${value}`)?.focus();
	}
</script>

<div class={line ? 'flex h-12 shrink-0 items-center border-b px-2' : 'w-fit rounded-lg bg-muted p-[3px]'}>
	<div role="tablist" tabindex="-1" aria-label={label} class="flex {line ? 'h-full min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]' : 'h-[26px]'}" {onkeydown}>
		{#each tabs as t (t.value)}
			<button
				type="button"
				role="tab"
				id="{id}-tab-{t.value}"
				aria-selected={value === t.value}
				aria-controls="{id}-{t.value}"
				tabindex={value === t.value ? 0 : -1}
				class="inline-flex items-center justify-center gap-1.5 px-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-selected:text-foreground {line
					? 'border-y-2 border-transparent aria-selected:border-b-foreground'
					: 'rounded-md border border-transparent aria-selected:bg-background aria-selected:shadow-sm dark:aria-selected:border-input dark:aria-selected:bg-input/30'}"
				onclick={() => (value = t.value)}
			>
				{#if content}{@render content(t)}{:else}{t.text}{/if}
			</button>
		{/each}
	</div>
	{@render end?.()}
</div>
