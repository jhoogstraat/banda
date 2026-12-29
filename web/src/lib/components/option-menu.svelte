<script lang="ts">
	import type { Component } from 'svelte';
	import Chip from '#lib/chat/chip.svelte';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';

	// A composer toolbar chip that picks one of a few values (model, effort).
	let {
		value = $bindable(),
		options,
		icon: Icon,
		label
	}: { value: string; options: string[]; icon: Component; label: string } = $props();
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Chip {...props} aria-label="{label}: {value}"><Icon /> {value}</Chip>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="start" class="w-48">
		<DropdownMenu.Label>{label}</DropdownMenu.Label>
		<DropdownMenu.RadioGroup bind:value>
			{#each options as o (o)}<DropdownMenu.RadioItem value={o} closeOnSelect>{o}</DropdownMenu.RadioItem>{/each}
		</DropdownMenu.RadioGroup>
	</DropdownMenu.Content>
</DropdownMenu.Root>
