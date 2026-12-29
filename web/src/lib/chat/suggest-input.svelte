<script lang="ts">
	import { tick } from 'svelte';
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import { complete, type Suggestion } from '#lib/compose.js';

	// A message's text. Enter sends the form it is in, Shift+Enter adds a line. `suggest` completes the word before the caret.
	let {
		value = $bindable(''),
		ref = $bindable(null),
		placeholder,
		suggest = () => [],
		class: className = ''
	}: { value: string; ref?: HTMLTextAreaElement | null; placeholder: string; suggest?: (before: string) => Suggestion[]; class?: string } = $props();

	const list = $props.id();
	let before = $state<string>(); // the text before the caret; undefined when closed
	let at = $state(0);
	let place = $state({ left: 0, bottom: 0 });
	const options = $derived(before === undefined ? [] : suggest(before));

	function look() {
		before = ref!.value.slice(0, ref!.selectionStart);
		const box = ref!.getBoundingClientRect(); // fixed: the message box clips overflow
		place = { left: box.left, bottom: innerHeight - box.top + 4 };
	}

	async function pick(o: Suggestion) {
		const done = complete(value, ref!.selectionStart, o);
		value = done.text;
		before = undefined;
		await tick();
		ref!.setSelectionRange(done.caret, done.caret);
	}

	function key(e: KeyboardEvent) {
		if (e.isComposing) return;
		const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
		if (options.length && step) at = (at + step + options.length) % options.length;
		else if (options.length && (e.key === 'Enter' || e.key === 'Tab')) pick(options[Math.min(at, options.length - 1)]);
		else if (options.length && e.key === 'Escape') before = undefined;
		else if (e.key === 'Enter' && !e.shiftKey) ref!.form?.requestSubmit();
		else return;
		e.preventDefault();
		e.stopPropagation();
	}
</script>

<textarea
	bind:this={ref}
	bind:value
	name="message"
	{placeholder}
	aria-controls={options.length ? list : undefined}
	aria-activedescendant={options.length ? `${list}-${at}` : undefined}
	class="field-sizing-content block max-h-48 min-h-10 w-full resize-none bg-transparent p-3 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm {className}"
	oninput={() => {
		at = 0;
		look();
	}}
	onkeydown={key}
	onkeyup={(e) => /^(Arrow(Left|Right)|Home|End)$/.test(e.key) && look()}
	onclick={look}
	onblur={() => (before = undefined)}
></textarea>

{#if options.length}
	<ul
		id={list}
		role="listbox"
		aria-label="Suggestions"
		class="fixed z-50 max-h-60 {options[0].slash ? 'w-96' : 'w-56'} max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10"
		style:left="{place.left}px"
		style:bottom="{place.bottom}px"
	>
		{#each options as o, i (o.id ?? o.name)}
			<!-- svelte-ignore a11y_click_events_have_key_events (the textarea handles the keys; mousedown keeps its focus) -->
			<li
				id="{list}-{i}"
				role="option"
				aria-selected={i === at}
				class="flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 {i === at ? 'bg-accent text-accent-foreground' : ''}"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => pick(o)}
				onmouseenter={() => (at = i)}
			>
				{#if o.slash}
					<span class="shrink-0 font-mono">/{o.name}</span>
					{#if o.slash.argumentHint}<span class="shrink-0 font-mono text-xs text-muted-foreground">{o.slash.argumentHint}</span>{/if}
					<span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{o.slash.description}</span>
				{:else}
					{#if !o.id}<SparklesIcon class="size-4" />{/if}{o.name}
				{/if}
			</li>
		{/each}
	</ul>
{/if}
