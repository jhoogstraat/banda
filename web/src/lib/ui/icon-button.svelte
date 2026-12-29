<script lang="ts">
	import type { Component } from 'svelte';
	import Button, { type ButtonProps } from './button.svelte';

	// A button that is only an icon, named by its tooltip. `keys` is its shortcut.
	let { icon: Icon, label, keys, ...rest }: ButtonProps & { icon: Component; label: string; keys?: string } = $props();
</script>

<Button variant="ghost" size="icon-sm" aria-label={label} data-tip={label} data-keys={keys} {...rest}><Icon /></Button>
