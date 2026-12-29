<script lang="ts">
	// Settings: the team's app is there, and I haven't connected to it: the one nudge its section gives me.
	import ForgeMark from '#lib/components/forge-mark.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { connectUrl, forgeName } from '#lib/forge.js';
	import type { Forge } from '#lib/gen/banda/v1/banda_pb.js';

	let { forge: f, on = '' }: { forge: Forge; /** " on <host>", when there are several. */ on?: string } = $props();
	const name = $derived(forgeName(f.kind));
</script>

<div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
	<p class="min-w-0 flex-1 basis-48 text-muted-foreground">
		Everyone connects their own {name} account once, under Accounts. You haven’t yet{on}.
	</p>
	<Button size="sm" variant="outline" href={connectUrl(f)} data-sveltekit-reload>
		<ForgeMark kind={f.kind} class="size-3.5" />
		{f.connection?.broken ? 'Reconnect' : 'Connect'}
		{name}
	</Button>
</div>
