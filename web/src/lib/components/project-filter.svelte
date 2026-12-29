<script lang="ts">
	import ListFilterIcon from '@lucide/svelte/icons/list-filter';
	import { threads } from '#lib/threads.svelte.js';
	import IconButton from '#lib/ui/icon-button.svelte';
	import MenuItem from '#lib/ui/menu-item.svelte';
	import Menu from '#lib/ui/menu.svelte';
	import { noRepo, projectName } from '#lib/projects.js';

	// Shows one project's threads only, in the sidebar and on the team board alike.
	let { projects }: { projects: string[] } = $props();
</script>

<Menu align="end" class="w-60">
	{#snippet button(opener)}
		<IconButton {...opener} icon={ListFilterIcon} label={threads.project ? `Project: ${projectName(threads.project)}` : 'Filter by project'} variant={threads.project ? 'secondary' : 'ghost'} />
	{/snippet}
	<MenuItem picked={!threads.project} onclick={() => (threads.project = '')}>All projects</MenuItem>
	{#each projects as p (p)}
		<MenuItem picked={threads.project === p} title={p === noRepo ? undefined : p} onclick={() => (threads.project = p)}><span class="truncate">{projectName(p)}</span></MenuItem>
	{/each}
</Menu>
