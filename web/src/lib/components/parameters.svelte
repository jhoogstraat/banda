<script lang="ts">
	import Code from '#lib/chat/code.svelte';

	// What a tool without a look of its own is called with.
	let { input }: { input: unknown } = $props();
</script>

<h4 class="mt-2 mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Parameters</h4>
<div class="rounded-md bg-muted/50"><Code code={JSON.stringify(input, null, 2)} name="json" /></div>
