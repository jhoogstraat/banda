<script lang="ts">
	import GitMergeConflictIcon from '@lucide/svelte/icons/git-merge-conflict';
	import StatusDot from '#lib/components/status-dot.svelte';
	import PullRequestChip from '#lib/components/pull-request-chip.svelte';
	import UserAvatar from '#lib/components/user-avatar.svelte';
	import { Status, type Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { threads, unread, userName, waiting } from '#lib/threads.svelte.js';
	import { doing, overlapsWith, projectName, titleOf } from '#lib/projects.js';
	import { ago } from '#lib/format.js';

	// One group of a person's threads as cards (the team board, a person's page), the first `max` shown until unfolded.
	// `folded`: a line with their number stands for all of them until then.
	let { name, list, max = Infinity, folded = false }: { name: string; list: Thread[]; max?: number; folded?: boolean } = $props();
	let all = $state(false);
	const more = $derived(all ? 0 : list.length - max);
</script>

{#snippet unfold(text: string, n: number)}
	<button class="hit px-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground" onclick={() => (all = true)}>{text} <span class="tabular-nums">{n}</span></button>
{/snippet}

{#if list.length && folded && !all}
	{@render unfold(name, list.length)}
{:else if list.length}
	<section aria-label={name} class="flex flex-col gap-2">
		<h3 class="px-1 text-xs font-medium text-muted-foreground">
			{name} <span class="tabular-nums">{list.length}</span>
		</h3>
		{#each more > 0 ? list.slice(0, max) : list as t (t.id)}{@render card(t)}{/each}
		{#if more > 0}{@render unfold('Show all', list.length)}{/if}
	</section>
{/if}

{#snippet card(t: Thread)}
	{@const line = doing(t, threads.me?.id, userName)}
	<a
		href="/t/{t.id}"
		class="block rounded-lg border bg-card p-3 text-sm transition-colors hover:border-foreground/25 {t.status === Status.SUSPENDED ? 'text-muted-foreground' : ''}"
	>
		<div class="flex items-center gap-2">
			<StatusDot status={t.status} waiting={waiting(t)} />
			<span class="truncate {unread(t) ? 'font-semibold' : ''}">{titleOf(t)}</span>
			{#if unread(t)}<span class="sr-only">Unread</span>{/if}
		</div>
		<p class="mt-1 text-xs {t.envWaiting ? 'break-words' : 'truncate'} {t.status === Status.ERRORED ? 'text-destructive' : 'text-muted-foreground'}" title={line}>
			<span class={waiting(t) && 'font-medium text-attention-text marker inline-block max-w-full truncate align-bottom'}>{line || ' '}</span>
		</p>
		<div class="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
			<span class="truncate">{projectName(t.repoUrl)}</span>
			<span class="shrink-0 tabular-nums">{ago(t.activity?.time ?? t.updatedAt, threads.now)}</span>
			{#if t.pullRequest}<PullRequestChip pr={t.pullRequest} small />{/if}
			{#if t.overlapCount}
				{@const label = overlapsWith(t)}
				<span role="img" class="flex shrink-0 items-center gap-0.5 text-warning-foreground" aria-label={label} title={label}>
					<GitMergeConflictIcon class="size-3" />{t.overlapCount}
				</span>
			{/if}
			{#if t.presentUserIds.length}
				<span class="ml-auto flex shrink-0 -space-x-1.5" title="Here now: {t.presentUserIds.map(userName).join(', ')}">
					{#each t.presentUserIds.slice(0, 3) as u (u)}
						<UserAvatar name={userName(u)} class="size-5 ring-2 ring-card" />
					{/each}
				</span>
			{/if}
		</div>
	</a>
{/snippet}
