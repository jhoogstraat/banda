<script lang="ts" generics="T extends string | number | undefined">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import { cn } from 'cn';
	import { choices } from '#lib/options.js';

	// The system's own list to pick from. An option is its value, or [value, text].
	let {
		value = $bindable(),
		options,
		small = false,
		class: className,
		...rest
	}: { value?: T; options: readonly (T | readonly [T, string])[]; small?: boolean } & Omit<HTMLSelectAttributes, 'value'> = $props();
</script>

<div class={cn('relative w-fit', className)}>
	<select bind:value data-slot="native-select" class="field appearance-none py-1 pr-8 pl-2.5 text-sm {small ? 'h-7 pointer-coarse:h-9' : 'h-8 pointer-coarse:h-9'}" {...rest}>
		{#each choices(options, value) as [v, text] (v)}
			<option value={v} class="bg-[Canvas] text-[CanvasText]">{text}</option>
		{/each}
	</select>
	<ChevronDownIcon class="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
</div>
