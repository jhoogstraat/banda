<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import BellIcon from '@lucide/svelte/icons/bell';
	import Chevron from '#lib/ui/chevron.svelte';
	import ChevronsUpDownIcon from '@lucide/svelte/icons/chevrons-up-down';
	import HandIcon from '@lucide/svelte/icons/hand';
	import KeyboardIcon from '@lucide/svelte/icons/keyboard';
	import KeyRoundIcon from '@lucide/svelte/icons/key-round';
	import LogOutIcon from '@lucide/svelte/icons/log-out';
	import SearchIcon from '@lucide/svelte/icons/search';
	import SquarePenIcon from '@lucide/svelte/icons/square-pen';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import UserIcon from '@lucide/svelte/icons/user';
	import UsersIcon from '@lucide/svelte/icons/users';
	import IconButton from '#lib/ui/icon-button.svelte';
	import ProjectFilter from '#lib/components/project-filter.svelte';
	import Dialog from '#lib/ui/dialog.svelte';
	import MenuItem from '#lib/ui/menu-item.svelte';
	import Menu from '#lib/ui/menu.svelte';
	import NewThreadDialog from '#lib/components/new-thread-dialog.svelte';
	import StatusDot from '#lib/components/status-dot.svelte';
	import PullRequestChip from '#lib/components/pull-request-chip.svelte';
	import UserAvatar from '#lib/components/user-avatar.svelte';
	import type { Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { phone } from '#lib/phone.js';
	import { asking, asks, raceTitle, size, type Family } from '#lib/inbox.js';
	import { ui } from '#lib/shortcuts.svelte.js';
	import { askNotify, signOut, matches, projects, sidebarSections, threads, unfolded, unread, userName, waiting } from '#lib/threads.svelte.js';
	import { ago } from '#lib/format.js';
	import { titleOf } from '#lib/projects.js';

	const sections = $derived.by(sidebarSections);
	const name = $derived(threads.me?.name ?? '');
	let newOpen = $state(false);

	afterNavigate(() => (ui.drawer = false)); // a link in it was followed
</script>

{#snippet title(text: string, n: number)}
	{text}
	<span class="ml-auto rounded-full px-1.5 text-[10px] tabular-nums {text === 'Needs input' ? 'bg-attention-surface text-attention-foreground' : 'bg-sidebar-accent'}">{n}</span>
{/snippet}

<!-- A thread, or with race the race's row: its most urgent try t, its title and count, linking to compare. -->
{#snippet row(t: Thread, byline = false, race?: Family)}
	{@const fresh = race ? race.children.some((c) => unread(c.thread)) : unread(t)}
	{@const wait = waiting(t)}
	<a
		href={race ? `/compare?race=${race.race}` : `/t/${t.id}`}
		title={race ? raceTitle(t) : t.title || undefined}
		class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-sidebar-accent/50 {!race && page.params.id === t.id
			? 'bg-sidebar-accent font-medium hover:bg-sidebar-accent'
			: ''}"
	>
		<!-- Common room leads every row with the owner's face; the others only where the owner isn't you. -->
		<span class="relative shrink-0 {byline ? '' : 'hidden common-room:inline-flex'}">
			<UserAvatar name={userName(t.ownerId)} class="size-5" />
			<span class="absolute -right-0.5 -bottom-0.5 flex rounded-full bg-sidebar p-px"><StatusDot status={t.status} waiting={wait} /></span>
		</span>
		{#if !byline}<span class="contents common-room:hidden"><StatusDot status={t.status} waiting={wait} /></span>{/if}
		<span class="truncate {fresh ? 'font-semibold text-sidebar-foreground' : ''}">
			<span class={wait ? 'marker inline-block max-w-full truncate align-bottom' : ''}>{race ? `${raceTitle(t)} · ${race.children.length} tries` : titleOf(t)}</span>
			{#if t.envWaiting && !race}<span class="block truncate text-xs font-normal text-muted-foreground" title={t.envWaiting}>{t.envWaiting}</span>{/if}
		</span>
		{#if wait && !byline}
			<span class="shrink-0 rounded-full bg-attention-surface px-1.5 text-[10px] text-attention-foreground" title={wait}>{asking(asks(t))}</span>
		{:else if t.pullRequest && !race}
			<PullRequestChip pr={t.pullRequest} small />
		{/if}
		{#if fresh}<span class="sr-only">Unread</span>{/if}
		<span class="ml-auto shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{ago(t.updatedAt, threads.now)}</span>
	</a>
{/snippet}

<!-- A thread with its sub-threads, folded by default: the fold button shows their status dots. -->
{#snippet family(f: Family, byline = false)}
	{@const open = unfolded(f)}
	<div class="flex items-center">
		<div class="min-w-0 flex-1">{@render row(f.thread, byline, f.race ? f : undefined)}</div>
		{#if f.children.length}
			<button
				class="flex shrink-0 items-center gap-0.5 rounded-md px-1 py-1.5 text-[10px] text-muted-foreground tabular-nums hover:bg-sidebar-accent/50"
				aria-expanded={open}
				aria-label="{open ? 'Fold' : 'Unfold'} {f.children.length} {f.race ? 'tries' : 'sub-threads'}"
				onclick={() => (threads.expanded[f.race ?? f.thread.id] = !open)}
			>
				{#if !open}{#each f.children.slice(0, 4) as c (c.thread.id)}<StatusDot status={c.thread.status} waiting={waiting(c.thread)} />{/each}{/if}
				{f.children.length}
				<Chevron {open} class="size-3" />
			</button>
		{/if}
	</div>
	{#if open}
		<div class="ml-3 space-y-0.5 border-l pl-1">{#each f.children as c (c.thread.id)}{@render family(c)}{/each}</div>
	{/if}
{/snippet}

{#snippet section(text: string, list: Family[], fold = false, byline = false)}
	{@const n = list.reduce((n, f) => n + size(f), 0)}
	{@const login = text === 'Needs input' && threads.loginNeeded}
	{#if list.length && fold}
		<details class="group space-y-0.5" aria-label={text}>
			<summary class="flex cursor-pointer list-none items-center gap-1 px-2 py-1 text-xs font-medium text-muted-foreground">
				<Chevron class="size-3" />
				{@render title(text, n)}
			</summary>
			{#each list as f (f.race ?? f.thread.id)}{@render family(f)}{/each}
		</details>
	{:else if list.length || login}
		<section class="space-y-0.5" aria-label={text}>
			<h2 class="flex items-center px-2 py-1 text-xs font-medium text-muted-foreground">{@render title(text, n + Number(login))}</h2>
			{#if login}
				<a href="/settings" class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-semibold hover:bg-sidebar-accent/50">
					<KeyRoundIcon class="size-3.5 text-attention-text" /> <span class="marker">Log in to Claude</span>
				</a>
			{/if}
			{#each list as f (f.race ?? f.thread.id)}{@render family(f, byline)}{/each}
		</section>
	{/if}
{/snippet}

{#snippet contents()}
	<div class="flex flex-col gap-3 p-3">
		<span class="px-1 font-heading text-lg font-semibold tracking-tight highlighter:font-extrabold highlighter:tracking-tighter logbook:text-xl common-room:text-2xl common-room:font-extrabold common-room:tracking-tighter common-room:text-primary">Banda</span>
		<div class="flex items-center gap-1">
			<label class="flex h-8 w-full min-w-0 items-center gap-1.5 rounded-lg border border-input px-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
				<SearchIcon class="size-4 shrink-0 text-muted-foreground" />
				<input placeholder="Search" aria-label="Search threads" bind:value={threads.search} class="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm" />
			</label>
			<ProjectFilter projects={projects()} />
			<IconButton icon={UsersIcon} label="Team" keys="G T" href="/team" variant={page.url.pathname === '/team' ? 'secondary' : 'ghost'} />
			<IconButton icon={SquarePenIcon} label="New thread" keys="C" onclick={() => (newOpen = true)} />
		</div>
	</div>
	<div class="flex min-h-0 flex-1 flex-col space-y-3 overflow-auto overscroll-contain px-2 pb-3 [scrollbar-width:none]">
		<a
			href="/decisions"
			class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-sidebar-accent/50 {page.url.pathname === '/decisions'
				? 'bg-sidebar-accent font-medium hover:bg-sidebar-accent'
				: ''}"
		>
			<HandIcon class="size-4 text-muted-foreground" /> Decisions
			{#if threads.decisions.length}
				<span class="ml-auto rounded-full bg-attention-surface px-1.5 text-[10px] font-semibold text-attention-foreground tabular-nums" aria-label="{threads.decisions.length} pending">
					{threads.decisions.length}
				</span>
			{/if}
		</a>
		{#if threads.loaded && !threads.list.length && !threads.mentioned.length}
			<div class="space-y-1 px-4 py-8 text-center text-xs text-muted-foreground">
				<p class="text-sm font-medium text-sidebar-foreground">No threads yet</p>
				<p>Describe a task and an agent starts working on it in its own environment.</p>
			</div>
		{/if}
		{@render section('Mentioned', threads.mentioned.filter(matches).map((thread) => ({ thread, children: [] })), false, true)}
		{@render section('Needs input', sections.needs)}
		{@render section('Ready', sections.ready)}
		{@render section('Working', sections.working, true)}
		{@render section('Earlier', sections.earlier, true)}
		{@render section('Snoozed', sections.snoozed, true)}
		{@render section('Settled', sections.settled, true)}
	</div>
	<div class="border-t p-2">
		<Menu class="w-60">
			{#snippet button(opener)}
				<button {...opener} type="button" class="flex w-full items-center gap-2 rounded-md p-1 text-left hover:bg-sidebar-accent/50" aria-label="Account">
					<UserAvatar {name} class="size-7" />
					<span class="min-w-0 flex-1 truncate text-sm">{name}</span>
					<ChevronsUpDownIcon class="size-4 shrink-0 text-muted-foreground" />
				</button>
			{/snippet}
			{#if threads.me}<MenuItem href="/u/{threads.me.id}"><UserIcon />Your profile</MenuItem>{/if}
			<MenuItem href="/settings" keys="G S"><SettingsIcon />Settings</MenuItem>
			{#if threads.notify === 'default'}
				<MenuItem onclick={askNotify}><BellIcon />Enable notifications</MenuItem>
			{:else}
				<MenuItem href="/settings#notifications"><BellIcon />Notifications</MenuItem>
			{/if}
			<MenuItem href="/settings#shortcuts"><KeyboardIcon />Keyboard shortcuts</MenuItem>
			<div role="separator" class="-mx-1 my-1 h-px bg-border"></div>
			<!-- Leaves the app with a full reload. -->
			<MenuItem href="/auth/logout" onclick={(e) => (e.preventDefault(), signOut())}><LogOutIcon />Sign out</MenuItem>
		</Menu>
	</div>
{/snippet}

<!-- The only place that knows about screen sizes: a column on a desktop, a drawer on phones. -->
{#if !phone.current}
	<div class="shrink-0 overflow-hidden transition-[width] duration-200 {ui.sidebar ? 'w-64' : 'w-0'}" inert={!ui.sidebar}>
		<div class="flex h-full w-64 flex-col border-r bg-sidebar text-sidebar-foreground">{@render contents()}</div>
	</div>
{:else if ui.drawer}
	<!-- It takes the focus itself: in the search field, a phone's keyboard would cover it. -->
	<Dialog title="Sidebar" bare autofocus onclose={() => (ui.drawer = false)} class="drawer m-0 h-dvh max-h-none w-72 rounded-none border-r bg-sidebar text-sidebar-foreground">
		<div class="flex h-full flex-col">{@render contents()}</div>
	</Dialog>
{/if}
{#if newOpen}<NewThreadDialog onclose={() => (newOpen = false)} />{/if}
