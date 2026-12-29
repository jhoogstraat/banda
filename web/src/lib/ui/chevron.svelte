<script lang="ts">
	// Turns down once what it heads is open: by `open`, or by the <details> group around it.
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { cn } from 'cn';

	let { open, class: className }: { open?: boolean; class?: string } = $props();
</script>

<ChevronRightIcon class={cn('size-3.5 shrink-0 transition-transform', open === undefined ? 'group-open:rotate-90' : open && 'rotate-90', className)} />
