<script lang="ts">
	import BrainIcon from '@lucide/svelte/icons/brain';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import XCircleIcon from '@lucide/svelte/icons/x-circle';
	import LoaderIcon from '@lucide/svelte/icons/loader';
	import Markdown from '#lib/chat/markdown.svelte';
	import Fold from '#lib/ui/fold.svelte';
	import type { Step } from '#lib/events.js';
	import { summary } from '#lib/tools.js';
	import ToolCall from './tool-call.svelte';

	// What the agent did between two texts. More than one step folds into a "Used N tools" row
	// that shows the latest action while closed.
	let { steps }: { steps: Step[] } = $props();

	const all = $derived(summary(steps));
</script>

{#snippet step(s: Step)}
	{#if s.kind === 'tool'}
		<ToolCall tool={s} />
	{:else}
		<Fold line="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" body="mt-3">
			{#snippet head()}<BrainIcon class="size-4" /> Thinking{/snippet}
			<Markdown text={s.text} class="text-sm text-muted-foreground" />
		</Fold>
	{/if}
{/snippet}

{#if steps.length === 1}
	{@render step(steps[0])}
{:else}
	<Fold class="text-muted-foreground" body="ml-4 border-l pl-1">
		{#snippet head(open)}
			<ChevronRightIcon class="size-3.5 shrink-0 transition-transform {open ? 'rotate-90' : ''}" />
			<span class="shrink-0 font-medium text-foreground">{all.title}</span>
			{#if all.failed}<span class="flex shrink-0 items-center gap-1 text-destructive"><XCircleIcon class="size-3.5" />{all.failed}</span>{/if}
			<span class="min-w-0 flex-1 truncate font-mono {open ? 'invisible' : ''}">{all.latest}</span>
			{#if all.running}<LoaderIcon class="size-3 shrink-0 animate-spin" />{/if}
		{/snippet}
		<div class="text-foreground">{#each steps as s, i (i)}{@render step(s)}{/each}</div>
	</Fold>
{/if}
