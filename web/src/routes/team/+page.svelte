<script lang="ts">
	import FlagIcon from '@lucide/svelte/icons/flag';
	import PageHeader from '#lib/components/page-header.svelte';
	import ThreadGroup from '#lib/components/thread-group.svelte';
	import UserAvatar from '#lib/components/user-avatar.svelte';
	import ProjectFilter from '#lib/components/project-filter.svelte';
	import { boardCounts, boardPeople, projectOf, projectsOf } from '#lib/projects.js';
	import { threads, userName, teamBoard } from '#lib/threads.svelte.js';
	import Chevron from '#lib/ui/chevron.svelte';
	import IconButton from '#lib/ui/icon-button.svelte';
	import Brief from '#lib/components/brief.svelte';

	// Everyone's recent, unsettled threads, live.
	const board = teamBoard();
	const list = $derived(board.list ?? []);

	const me = $derived(threads.me?.id ?? '');
	const projects = $derived(projectsOf(list));
	const shown = $derived(list.filter((t) => !threads.project || projectOf(t) === threads.project));

	const people = $derived(boardPeople(shown, threads.users, me, threads.now));
	let everyone = $state(false);
	const quiet = $derived(people.filter((p) => p.quiet).length);

	// Unfolded people (all on wide screens; on a phone only me).
	const wide = typeof matchMedia !== 'undefined' && matchMedia('(min-width: 768px)').matches;
	let open = $state<Record<string, boolean>>({});
</script>

<div class="flex min-w-0 flex-1 flex-col">
	<PageHeader>
		<h1 class="text-sm font-medium">Team</h1>
		{#if board.offline}<span class="text-xs text-muted-foreground">Reconnecting…</span>{/if}
		<div class="ml-auto flex items-center gap-1">
			<IconButton icon={FlagIcon} label="Races" href="/compare" />
			<ProjectFilter {projects} />
		</div>
	</PageHeader>

	<div class="min-h-0 flex-1 overflow-y-auto">
		<Brief />
		<div class="flex flex-col gap-3 p-4 md:snap-x md:scroll-pl-4 md:flex-row md:items-start md:gap-4 md:overflow-x-auto">
			{#each people.filter((p) => everyone || !p.quiet) as p (p.id)}
				{@const unfolded = open[p.id] ?? (wide || p.id === me)}
				<section class="flex shrink-0 flex-col gap-2 md:w-72 md:snap-start">
					<!-- The row folds the column (its button covers the row); the name on top opens the person's page. The numbers go under a name, as on the phone. -->
					<h2 class="relative flex flex-wrap items-center gap-x-2 rounded-md px-1 py-0.5 text-sm font-medium hover:bg-accent/50">
						<Chevron open={unfolded} class="size-3 text-muted-foreground" />
						<a href="/u/{p.id}" class="relative z-10 flex max-w-[calc(100%-1.25rem)] items-center gap-2 hover:underline">
							<UserAvatar name={userName(p.id)} class="size-6" />
							<span class="truncate">{p.id === me ? 'You' : userName(p.id)}</span>
						</a>
						<span class="w-full pl-13 text-xs font-normal text-muted-foreground tabular-nums">
							{boardCounts(p)}
						</span>
						<button
							class="absolute inset-0 rounded-md"
							aria-label={p.id === me ? 'You' : userName(p.id)}
							aria-expanded={unfolded}
							onclick={() => (open[p.id] = !unfolded)}
						></button>
					</h2>
					{#if !board.list}
						<div class="space-y-2" aria-hidden="true" data-testid="board-skeleton">
							{#each [0, 1] as i (i)}<div class="animate-pulse rounded-md bg-muted h-16"></div>{/each}
						</div>
					{:else if unfolded}
						<ThreadGroup name={p.id === me ? 'Needs you' : 'Needs them'} list={p.needs} />
						<ThreadGroup name="Working" list={p.working} />
						<ThreadGroup name="Done recently" list={p.done} max={3} />
						<ThreadGroup name="Paused earlier" list={p.older} folded />
						{#if !p.needs.length && !p.working.length && !p.done.length && !p.older.length}
							<p class="px-1 text-xs text-muted-foreground">Nothing this week.</p>
						{/if}
					{/if}
				</section>
			{/each}
			{#if quiet}
				<button class="hit flex shrink-0 items-center gap-2 rounded-md px-1 py-1 text-xs font-medium text-muted-foreground hover:text-foreground" aria-expanded={everyone} onclick={() => (everyone = !everyone)}>
					<Chevron open={everyone} class="size-3" />Quiet this week <span class="tabular-nums">{quiet}</span>
				</button>
			{/if}
		</div>
	</div>
</div>
