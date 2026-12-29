<script lang="ts">
	// Settings: the team's app on a forge host in a row: what it is (children), who set it up, what is wrong with it.
	import type { Snippet } from 'svelte';
	import { timestampDate } from '@bufbuild/protobuf/wkt';
	import ForgeMark from '#lib/components/forge-mark.svelte';
	import Warning from '#lib/components/warning.svelte';
	import { appHistory, appProblem, attentionText } from '#lib/forge.js';
	import type { Forge } from '#lib/gen/banda/v1/banda_pb.js';
	import { userName } from '#lib/threads.svelte.js';

	let { forge: f, children, actions }: { forge: Forge; children: Snippet; actions: Snippet } = $props();
	const problem = $derived(appProblem(f));
	const at = $derived(f.app?.byHand ? undefined : f.lastChange?.at);
</script>

<div class="flex flex-wrap items-start gap-x-3 gap-y-2 p-4">
	<span class="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><ForgeMark kind={f.kind} class="size-5" /></span>
	<div class="min-w-0 flex-1 basis-48 space-y-0.5">
		{@render children()}
		{#if problem}
			<p class="text-sm text-destructive">{problem}</p>
		{:else}
			<p class="text-xs text-muted-foreground" title={at && timestampDate(at).toLocaleString()}>{appHistory(f, userName)}</p>
			{#if f.app?.needsAttention}<Warning text={attentionText(f)} />{/if}
		{/if}
	</div>
	{@render actions()}
</div>
