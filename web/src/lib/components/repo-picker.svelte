<script lang="ts">
	import FolderIcon from '@lucide/svelte/icons/folder';
	import FolderGit2Icon from '@lucide/svelte/icons/folder-git-2';
	import GitBranchIcon from '@lucide/svelte/icons/git-branch';
	import ForgeMark from '#lib/components/forge-mark.svelte';
	import Chip from '#lib/chat/chip.svelte';
	import { api } from '#lib/api.js';
	import { forgeName } from '#lib/forge.js';
	import type { ForgeRepo, ListForgeReposResponse } from '#lib/gen/banda/v1/banda_pb.js';
	import { projects } from '#lib/threads.svelte.js';
	import Button from '#lib/ui/button.svelte';
	import Input from '#lib/ui/input.svelte';
	import MenuItem from '#lib/ui/menu-item.svelte';
	import Menu from '#lib/ui/menu.svelte';
	import { noRepo, projectName } from '#lib/projects.js';

	// The composer chip for the repository (or noRepo) and base branch of a new thread.
	let { repoUrl = $bindable(), baseBranch = $bindable() }: { repoUrl: string; baseBranch: string } = $props();

	let typed = $state('');
	const known = $derived([...new Set([repoUrl, ...projects()].filter((url) => url && url !== noRepo))]);
	// The caller's repositories on the forges they have a token for, or a host that lists them once connected. The URL
	// field filters them, and what is typed is searched on the forges too, for those beyond the first page.
	let mine = $state<ListForgeReposResponse>();
	let found = $state<ForgeRepo[]>([]);
	let failed = $state(false);
	const load = () => mine ?? api.listForgeRepos({}).then((r) => ([mine, failed] = [r, false]), () => (failed = true));
	$effect(() => {
		const query = typed.trim();
		if (!query || /[:/@]/.test(query)) return; // a URL isn't searched
		const timer = setTimeout(() => {
			api.listForgeRepos({ query }).then((r) => typed.trim() === query && (found = r.repos), () => {});
		}, 300);
		return () => clearTimeout(timer);
	});
	const matches = $derived(
		[...new Map([...found, ...(mine?.repos ?? [])].map((r) => [r.url, r])).values()]
			.filter((r) => !known.includes(r.url) && r.name.toLowerCase().includes(typed.trim().toLowerCase()))
			.slice(0, 8)
	);
	const Icon = $derived(repoUrl === noRepo ? FolderIcon : FolderGit2Icon);
</script>

{#snippet heading(text: string)}<p class="px-1.5 py-1 text-xs font-medium text-muted-foreground">{text}</p>{/snippet}
{#snippet repo(url: string, name: string, title = url)}
	<MenuItem picked={url === repoUrl} {title} onclick={() => (repoUrl = url)}><span class="truncate">{name}</span></MenuItem>
{/snippet}

<Menu class="w-80">
	{#snippet button(opener)}
		<Chip {...opener} onclick={(e) => (load(), opener.onclick(e))} class="min-w-0 max-sm:max-w-56" title={repoUrl === noRepo ? 'The agent works in an empty folder' : repoUrl}>
			<Icon />
			<span class="truncate">{repoUrl ? projectName(repoUrl) : 'Choose repository'}</span>
			{#if repoUrl !== noRepo}<GitBranchIcon class="ml-1" /> {baseBranch}{/if}
		</Chip>
	{/snippet}
	{#snippet children(close)}
		{@render heading('Repository')}
		{#each known as url (url)}{@render repo(url, projectName(url))}{/each}
		{#if matches.length}
			{@render heading('Your repositories')}
			{#each matches as r (r.url)}{@render repo(r.url, r.name, r.description || r.url)}{/each}
		{/if}
		{@render repo(noRepo, 'No repository', 'For work without code: the agent starts in an empty folder')}
		{#if mine?.connectHost}
			<MenuItem class="text-xs text-muted-foreground" href="/settings#{mine.connectForge}">
				<ForgeMark kind={mine.connectForge} class="size-3.5" /> Connect {forgeName(mine.connectForge)} to list your repositories on {mine.connectHost}
			</MenuItem>
		{/if}
		{#if failed}<p class="px-2 py-1 text-xs text-destructive">Couldn’t list your repositories. A URL still works.</p>{/if}
		<form
			class="flex gap-1 p-1"
			onsubmit={(e) => {
				e.preventDefault();
				[repoUrl, typed] = [typed.trim(), ''];
				close();
			}}
		>
			<Input bind:value={typed} placeholder="Search yours, or a URL" aria-label="Repository URL" class="h-7 min-w-0 text-xs" />
			<Button type="submit" size="sm" disabled={!typed.trim()}>Use</Button>
		</form>
		{#if repoUrl !== noRepo}
			<div class="mt-1 border-t p-1">
				{@render heading('Base branch')}
				<Input bind:value={baseBranch} aria-label="Base branch" class="h-7 text-xs" />
			</div>
		{/if}
	{/snippet}
</Menu>
