<script lang="ts">
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';

	let { text }: { text: string } = $props();
</script>

<p class="flex gap-1.5 text-xs text-warning-foreground">
	<TriangleAlertIcon class="mt-px size-3.5 shrink-0" />
	<span>{text}</span>
</p>
