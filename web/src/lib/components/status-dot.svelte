<script lang="ts">
	import { Status } from '#lib/gen/banda/v1/banda_pb.js';
	import { statusWords } from '#lib/projects.js';

	// waiting: "Waiting for you · Bash" (see waiting() in threads.svelte.ts) overrides the status: the agent is blocked on a person.
	// label: the state in a word beside the dot, or the words to say there.
	let { status, label = false, waiting = '' }: { status: Status; label?: boolean | string; waiting?: string } = $props();

	const dots: Partial<Record<Status, string>> = {
		[Status.STARTING]: 'bg-muted-foreground',
		[Status.WORKING]: 'bg-info animate-pulse highlighter:bg-foreground',
		[Status.AWAITING_INPUT]: 'bg-success highlighter:bg-muted-foreground',
		[Status.ERRORED]: 'bg-destructive',
		[Status.SUSPENDED]: 'border border-muted-foreground'
	};
	const text = $derived(waiting || (label === true ? statusWords[status] : label));
</script>

<span class="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap {label ? '' : 'shrink-0'}">
	<span class="size-2 shrink-0 rounded-full {waiting ? 'attention-dot' : dots[status]}"></span>
	{#if label}<span class="truncate text-xs {waiting ? 'font-medium text-attention-text marker' : 'text-muted-foreground'}" title={text || undefined}>{text}</span>{/if}
</span>
