<script lang="ts">
	import { goto } from '$app/navigation';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import FolderGit2Icon from '@lucide/svelte/icons/folder-git-2';
	import { projects } from '#lib/threads.svelte.js';
	import Picker from '#lib/ui/picker.svelte';
	import { noRepo, projectName } from '#lib/projects.js';

	let { onclose }: { onclose: () => void } = $props();

	let query = $state('');
	const url = $derived(query.trim());
	const open = (repo: string) => () => goto(`/?repo=${encodeURIComponent(repo)}`);
	const groups = $derived([
		{ heading: 'Projects', lines: projects().map((repo) => ({ key: repo, text: `${projectName(repo)} ${repo}`, run: open(repo) })) },
		{ heading: 'Clone', lines: /^(https?:\/\/|git@|ssh:\/\/)/.test(url) ? [{ key: 'clone', run: open(url) }] : [] }
	]);
</script>

<Picker title="New thread" placeholder="Search projects or paste a repository URL" bind:query {groups} empty="No projects yet. Paste a repository URL to clone it." {onclose}>
	{#snippet line({ key })}
		{#if key === 'clone'}
			<DownloadIcon /> Clone {url}
		{:else}
			<FolderGit2Icon />
			<span class="truncate">{projectName(key)}</span>
			{#if key !== noRepo}<span class="ml-auto truncate text-xs text-muted-foreground">{key}</span>{/if}
		{/if}
	{/snippet}
</Picker>
