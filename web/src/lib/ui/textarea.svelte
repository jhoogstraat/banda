<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { cn } from '#lib/utils.js';

	// Grows with its text.
	let { value = $bindable(), class: className, ...rest }: HTMLTextareaAttributes = $props();
</script>

<textarea bind:value class={cn('field field-sizing-content min-h-16 px-2.5 py-2', className)} {...rest}></textarea>
