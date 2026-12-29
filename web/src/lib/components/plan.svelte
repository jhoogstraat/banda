<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import CircleIcon from '@lucide/svelte/icons/circle';
	import ListTodoIcon from '@lucide/svelte/icons/list-todo';
	import Fold from '#lib/ui/fold.svelte';
	import type { PlanItem } from '#lib/gen/banda/v1/banda_pb.js';

	// The agent's latest task list, pinned above the composer while something is left to do.
	let { plan }: { plan: PlanItem[] } = $props();

	const done = $derived(plan.filter((t) => t.status === 'completed').length);
	const current = $derived(plan.find((t) => t.status === 'in_progress'));
</script>

{#if done < plan.length}
	<Fold open class="mb-2 rounded-lg border bg-muted/40 text-xs" line="flex w-full items-center gap-2 px-3 py-1.5" body="">
		{#snippet head(open)}
			<ListTodoIcon class="size-3.5 shrink-0 text-muted-foreground" />
			<span class="shrink-0 font-medium">Plan</span>
			<span class="shrink-0 text-muted-foreground">{done}/{plan.length} done</span>
			<span class="min-w-0 flex-1 truncate text-muted-foreground {open ? 'invisible' : ''}">{current?.activeForm || current?.content || ''}</span>
			<ChevronRightIcon class="size-3.5 shrink-0 text-muted-foreground transition-transform {open ? 'rotate-90' : ''}" />
		{/snippet}
		<ul class="max-h-48 space-y-0.5 overflow-y-auto px-3 pb-2">
			{#each plan as t, i (i)}
				<li
					class="flex items-center gap-2 rounded px-1 py-0.5 {t.status === 'completed'
						? 'text-muted-foreground line-through'
						: t.status === 'in_progress'
							? 'bg-primary/10 font-medium'
							: ''}"
				>
					{#if t.status === 'completed'}
						<CheckIcon class="size-3.5 shrink-0 text-success-foreground" />
					{:else}
						<CircleIcon class="size-3.5 shrink-0 {t.status === 'in_progress' ? 'animate-pulse fill-primary text-primary' : 'text-muted-foreground'}" />
					{/if}
					<span class="min-w-0 truncate">{t.status === 'in_progress' ? (t.activeForm || t.content) : t.content}</span>
				</li>
			{/each}
		</ul>
	</Fold>
{/if}
