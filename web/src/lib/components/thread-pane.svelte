<script lang="ts">
	import XIcon from '@lucide/svelte/icons/x';
	import Browser from '#lib/components/browser.svelte';
	import PullRequest from '#lib/components/pull-request.svelte';
	import DiffView from '#lib/components/diff-view.svelte';
	import FileBrowser from '#lib/components/file-browser.svelte';
	import IconButton from '#lib/ui/icon-button.svelte';
	import SidePane from '#lib/components/side-pane.svelte';
	import Terminal from '#lib/components/terminal.svelte';
	import Tabs from '#lib/ui/tabs.svelte';
	import { api, why } from '#lib/api.js';
	import type { Comment } from '#lib/diff.js';
	import type { Live, Thread } from '#lib/gen/banda/v1/banda_pb.js';

	// A thread's right pane. pending, focus, ask, posted and onsend are the Diff tab's review (see DiffView).
	let {
		threadId,
		thread,
		owner,
		live,
		open = $bindable(),
		tab = $bindable(),
		pending = $bindable(),
		focus = $bindable(),
		ask = $bindable(),
		port = $bindable(),
		diffVersion = 0,
		prVersion = 0,
		posted,
		onsend
	}: {
		threadId: string;
		thread?: Thread;
		owner: boolean;
		live?: Live;
		open?: boolean;
		tab: string;
		pending: Comment[];
		focus?: Comment;
		ask: boolean;
		// A port for the Browser tab to show (see Browser's want).
		port?: number;
		posted: (Comment & { by: string })[];
		onsend: (summary: string) => Promise<boolean>;
		// Bumped when the thread hears its diff changed.
		diffVersion?: number;
		// Bumped when the thread hears its pull request changed.
		prVersion?: number;
	} = $props();

	// A thread without a repository has no diff: its files are its work.
	const noRepo = $derived(!!thread && !thread.repoUrl);
	const tabs = $derived([
		...(noRepo ? [] : [{ value: 'diff', text: 'Diff' }]),
		...(thread?.pullRequest ? [{ value: 'pull', text: thread.forge === 'gitlab' ? 'Merge request' : 'Pull request' }] : []),
		{ value: 'files', text: 'Files' },
		{ value: 'browser', text: 'Browser' },
		{ value: 'terminal', text: 'Terminal' }
	]);
	const opened = $state<Record<string, boolean>>({});
	$effect(() => {
		if (noRepo && tab === 'diff') tab = 'files';
		opened[tab] = true;
	});
	// Loaded once the pane is open, and again whenever it changed.
	let diff = $state<string>();
	let failed = $state('');
	$effect(() => {
		diffVersion;
		if (!open || noRepo) return;
		const ctrl = new AbortController();
		let retry: ReturnType<typeof setTimeout>;
		const load = () =>
			api.getDiff({ threadId }, { signal: ctrl.signal }).then(
				(r) => (diff = r.diff),
				(e) => ctrl.signal.aborted || ((failed = why(e)), (retry = setTimeout(load, 2000)))
			);
		load();
		return () => {
			ctrl.abort();
			clearTimeout(retry);
		};
	});
</script>

<SidePane bind:open>
	<Tabs id="pane" {tabs} bind:value={tab} label="The thread's pane" line>
		{#snippet content(t)}{t.text}{#if t.value === 'diff' && pending.length}<span class="rounded-full bg-secondary px-1.5 text-[10px] text-secondary-foreground">{pending.length}</span>{/if}{/snippet}
		{#snippet end()}<IconButton icon={XIcon} label="Close the pane" class="ml-auto" onclick={() => (open = false)} />{/snippet}
	</Tabs>
	{#if tab === 'diff'}
		<div role="tabpanel" id="pane-diff" aria-labelledby="pane-tab-diff" class="flex min-h-0 flex-1 flex-col">
			{#if diff !== undefined}<DiffView {diff} overlaps={thread?.overlaps ?? []} bind:pending bind:focus bind:ask {posted} {onsend} />
			{:else}<p class="p-4 text-center text-sm text-muted-foreground" role="status">{failed ? `Couldn’t load the diff: ${failed}. Trying again…` : 'Loading the diff…'}</p>{/if}
		</div>
	{:else if tab === 'pull' && thread?.pullRequest}
		<div role="tabpanel" id="pane-pull" aria-labelledby="pane-tab-pull" class="min-h-0 flex-1 overflow-auto">
			<PullRequest {thread} {owner} version={prVersion} ondiff={() => (tab = 'diff')} />
		</div>
	{/if}
	<!-- These mount when their tab is first opened, and then stay alive: hidden, not removed. -->
	{#if opened.files}
		<div role="tabpanel" id="pane-files" aria-labelledby="pane-tab-files" class="min-h-0 flex-1 overflow-auto" hidden={tab !== 'files'}>
			<FileBrowser {threadId} version={noRepo ? String(thread?.status) : String(diffVersion)} />
		</div>
	{/if}
	{#if opened.browser}
		<div role="tabpanel" id="pane-browser" aria-labelledby="pane-tab-browser" class="min-h-0 flex-1" hidden={tab !== 'browser'}>
			<Browser {threadId} {live} status={thread?.status} {owner} bind:want={port} />
		</div>
	{/if}
	{#if opened.terminal}
		<div role="tabpanel" id="pane-terminal" aria-labelledby="pane-tab-terminal" class="min-h-0 flex-1" hidden={tab !== 'terminal'}>
			{#if owner}<Terminal kind={{ case: 'threadId', value: threadId }} />{:else}<p class="p-4 text-sm text-muted-foreground">Only the thread owner can open the terminal.</p>{/if}
		</div>
	{/if}
</SidePane>
