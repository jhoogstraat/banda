<script lang="ts">
	import BellOffIcon from '@lucide/svelte/icons/bell-off';
	import CornerLeftUpIcon from '@lucide/svelte/icons/corner-left-up';
	import FolderIcon from '@lucide/svelte/icons/folder';
	import GitPullRequestIcon from '@lucide/svelte/icons/git-pull-request';
	import GitPullRequestCreateIcon from '@lucide/svelte/icons/git-pull-request-create';
	import PanelRightIcon from '@lucide/svelte/icons/panel-right';
	import PullRequestChip from '#lib/components/pull-request-chip.svelte';
	import { noun } from '#lib/pullrequests.js';
	import UploadIcon from '@lucide/svelte/icons/upload';
	import IconButton from '#lib/ui/icon-button.svelte';
	import { push, type Action, type Page } from '#lib/actions.js';
	import PageHeader from '#lib/components/page-header.svelte';
	import StatusDot from '#lib/components/status-dot.svelte';
	import ThreadActions from '#lib/components/thread-actions.svelte';
	import { isSnoozed } from '#lib/snooze.js';
	import UserAvatar from '#lib/components/user-avatar.svelte';
	import type { Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { userName, waiting } from '#lib/threads.svelte.js';

	// The title gets the room; at a glance: status, Push or the pull request, presence, the pane. The rest is in
	// the "…" menu (ThreadActions). here: the others with the thread open. The actions are the command palette's too.
	// It sits in the thread page's @container, so it adapts to the column's width, phones included.
	let {
		thread,
		owner,
		offline,
		here,
		actions,
		act,
		ask,
		show,
		togglePane,
		paneOpen
	}: {
		thread?: Thread;
		owner: boolean;
		offline: boolean;
		here: string[];
		actions: Action[];
		paneOpen: boolean;
	} & Page = $props();

	const pr = $derived(thread?.pullRequestUrl ?? '');
</script>

<PageHeader>
	<h1 class="min-w-0 flex-1 truncate font-heading text-sm font-medium highlighter:font-semibold logbook:text-lg logbook:font-semibold" title={thread?.title}>{thread ? thread.title || 'Untitled thread' : ''}</h1>
	{#if thread}
		<span class="@lg:hidden"><StatusDot status={thread.status} waiting={waiting(thread)} /></span>
		<span class="hidden @lg:contents"><StatusDot status={thread.status} label waiting={waiting(thread)} /></span>
		{#if thread.settled}
			<span class="hidden text-xs text-muted-foreground @2xl:inline">Settled</span>
		{:else if isSnoozed(thread)}
			<BellOffIcon class="hidden size-3.5 shrink-0 text-muted-foreground @2xl:block" aria-label="Snoozed" />
		{/if}
		{#if !thread.repoUrl && owner}
			<button class="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground @2xl:flex" title="The agent works in a folder that lives only in this thread's environment: nothing is pushed. Click to add a repository." onclick={() => ask('repo')}>
				<FolderIcon class="size-3.5" />No repository
			</button>
		{:else if !thread.repoUrl}
			<span class="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground @2xl:flex" title="The agent works in a folder that lives only in this thread's environment: nothing is pushed.">
				<FolderIcon class="size-3.5" />No repository
			</span>
		{/if}
	{/if}
	{#if thread && !owner}
		<a href="/u/{thread.ownerId}" class="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground @lg:flex" title="Owner">
			<UserAvatar name={userName(thread.ownerId)} class="size-5" />{userName(thread.ownerId)}
		</a>
	{/if}
	{#if thread?.parentId}
		<a href="/t/{thread.parentId}" class="hidden max-w-48 min-w-0 shrink items-center gap-1 text-xs text-muted-foreground hover:text-foreground @3xl:flex" title="Spawned from {thread.parentTitle}">
			<CornerLeftUpIcon class="size-3.5 shrink-0" /><span class="truncate">from {thread.parentTitle || 'its parent'}</span>
		</a>
	{/if}
	{#if offline}<span class="shrink-0 text-xs text-muted-foreground">reconnecting…</span>{/if}
	<div class="flex shrink-0 items-center gap-0.5">
		{#if here.length}
			<div class="mr-1.5 flex -space-x-1.5" role="group" aria-label="Here now">
				{#each here.slice(0, 4) as u, i (u)}
					<!-- Phones show one face and the count. -->
					<span class={i ? 'hidden @lg:inline' : ''} data-tip="{userName(u)} · here now"><UserAvatar name={userName(u)} class="size-6 ring-2 ring-background" /></span>
				{/each}
				{#if here.length > 1}
					<span class="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium ring-2 ring-background @lg:hidden">+{here.length - 1}</span>
				{/if}
				{#if here.length > 4}
					<span
						class="hidden size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium ring-2 ring-background @lg:flex"
						data-tip="{here.slice(4).map(userName).join(', ')} · here now">+{here.length - 4}</span
					>
				{/if}
			</div>
		{/if}
		{#if thread?.pullRequest}
			<PullRequestChip pr={thread.pullRequest} onclick={() => show('pull')} />
		{:else if pr && owner && thread?.forgeReady}
			<IconButton icon={GitPullRequestCreateIcon} label="Create a {noun(thread.forge)}" onclick={() => ask('pull')} />
		{:else if pr}
			<IconButton icon={GitPullRequestIcon} label="Open a {noun(thread?.forge ?? '')}" href={pr} target="_blank" />
		{:else if owner && thread?.repoUrl}
			<IconButton icon={UploadIcon} label="Push the branch to origin" onclick={() => act(push(thread))} />
		{/if}
		<IconButton icon={PanelRightIcon} label="Toggle right pane" keys="P" variant={paneOpen ? 'secondary' : 'ghost'} onclick={togglePane} />
		{#if thread}
			<ThreadActions {thread} {owner} {actions} {act} />
		{/if}
	</div>
</PageHeader>
