<script lang="ts">
	import type { Component } from 'svelte';
	import CornerLeftUpIcon from '@lucide/svelte/icons/corner-left-up';
	import FlagIcon from '@lucide/svelte/icons/flag';
	import GitForkIcon from '@lucide/svelte/icons/git-fork';
	import StatusDot from '#lib/components/status-dot.svelte';
	import { api } from '#lib/api.js';
	import type { Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { threads, unread, waiting } from '#lib/threads.svelte.js';
	import { statusWords, titleOf } from '#lib/projects.js';

	// Under the header: where the thread came from, its tries and its sub-threads.
	// `version` changes with the thread's lineage events, which refetch the sub-threads.
	let { thread, version = 0 }: { thread: Thread; version?: number } = $props();

	const id = $derived(thread.id);
	const from = $derived(thread.forkedFrom);
	let fetched = $state<Thread[]>([]);
	$effect(() => {
		void version;
		api.listThreads({ parentId: id }).then((r) => (fetched = r.threads), () => {});
	});
	// My own sub-threads stay live through the inbox; teammates' ones refresh with the lineage events.
	const children = $derived.by(() => {
		const live = threads.list.filter((t) => t.parentId === id);
		return [...live, ...fetched.filter((f) => !live.some((l) => l.id === f.id))];
	});
</script>

{#snippet pill(href: string, text: string, Icon?: Component<{ class?: string }>, child?: Thread)}
	<a {href} title={text} class="flex max-w-64 shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 hover:bg-muted sm:max-w-md pointer-coarse:py-2 {child && unread(child) ? 'font-semibold' : ''}">
		{#if Icon}<Icon class="size-3.5 shrink-0 text-muted-foreground" />{:else if child}<StatusDot status={child.status} waiting={waiting(child)} />{/if}
		<span class="truncate">{text}</span>
		{#if child}<span class="sr-only">{waiting(child) || statusWords[child.status]}{unread(child) ? ', unread' : ''}</span>{/if}
	</a>
{/snippet}

{#if thread.parentId || from || thread.raceId || children.length}
	<nav class="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3 py-1.5 text-xs [scrollbar-width:none]" aria-label="Related threads">
		{#if thread.parentId}{@render pill(`/t/${thread.parentId}`, `From ${thread.parentTitle || 'its parent'}`, CornerLeftUpIcon)}{/if}
		{#if from}{@render pill(`/t/${from.threadId}`, `Forked from ${from.title || 'another thread'} after turn ${from.turn}`, GitForkIcon)}{/if}
		{#if thread.raceId}{@render pill(`/compare?race=${thread.raceId}`, 'Compare tries', FlagIcon)}{/if}
		{#each children as c (c.id)}{@render pill(`/t/${c.id}`, titleOf(c), undefined, c)}{/each}
	</nav>
{/if}
