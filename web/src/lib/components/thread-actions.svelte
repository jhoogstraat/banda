<script lang="ts">
	import BellOffIcon from '@lucide/svelte/icons/bell-off';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { snooze, snoozedUntil, type Action, type Page } from '#lib/actions.js';
	import { api } from '#lib/api.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import type { Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { presets } from '#lib/snooze.js';
	import { threads } from '#lib/threads.svelte.js';
	import Button from '#lib/ui/button.svelte';
	import IconButton from '#lib/ui/icon-button.svelte';
	import MenuItem from '#lib/ui/menu-item.svelte';
	import Menu from '#lib/ui/menu.svelte';

	// The header's "…" menu: everything about the thread that isn't needed at a glance, labelled, with its shortcut.
	let { thread, owner, actions, act }: { thread: Thread; owner: boolean; actions: Action[]; act: Page['act'] } = $props();

	const until = $derived(snoozedUntil(thread));
	let snoozing = $state(false);
	let custom = $state('');
</script>

{#snippet group(n: number)}
	{#each actions as { menu, icon: Icon, keys, run } (menu)}
		{#if menu?.[0] === n}<MenuItem {keys} onclick={run}><Icon /> {menu[1]}</MenuItem>{/if}
	{/each}
{/snippet}
{#snippet line()}<div role="separator" class="-mx-1 my-1 h-px bg-border"></div>{/snippet}

<Menu align="end" class="w-64">
	{#snippet button(opener)}<IconButton {...opener} icon={EllipsisIcon} label="More actions" />{/snippet}
	{#snippet children(close)}
		{@render group(1)}
		{@render line()}
		<MenuItem stay aria-expanded={snoozing} onclick={() => (snoozing = !snoozing)}>
			<BellOffIcon /> {until ? `Snoozed until ${until}` : 'Snooze'}
			<ChevronRightIcon class="ml-auto transition-transform {snoozing ? 'rotate-90' : ''}" />
		</MenuItem>
		{#if snoozing}
			<div class="ml-3 border-l pl-1">
				{#each presets as [label, date] (label)}<MenuItem onclick={() => act(snooze(thread, date()))}>{label}</MenuItem>{/each}
				<div class="flex gap-1 p-1">
					<Input type="datetime-local" bind:value={custom} class="h-7 min-w-0 text-xs" aria-label="Snooze until" />
					<Button size="sm" disabled={!custom} onclick={() => (close(), act(snooze(thread, new Date(custom))))}>Set</Button>
				</div>
				{#if until}<MenuItem onclick={() => act(snooze(thread))}>Unsnooze</MenuItem>{/if}
			</div>
		{/if}
		{@render group(2)}
		{#if owner}
			{@render line()}
			{@render group(3)}
			<!-- Only on an API key: a subscription runs only its owner's turns. -->
			{#if threads.teamIdentity}
				<MenuItem on={thread.teamIdentity} onclick={() => act(api.updateThread({ threadId: thread.id, teamIdentity: !thread.teamIdentity }))}>
					<span class="flex-1">
						Run on the team's Console account
						<span class="block text-xs text-muted-foreground">{thread.teamIdentity ? 'Teammates can run the agent here' : 'Runs on your own Claude login'}</span>
					</span>
				</MenuItem>
			{/if}
			{#if thread.teammateTurns}
				<MenuItem on={thread.trusted} onclick={() => act(api.updateThread({ threadId: thread.id, trusted: !thread.trusted }))}>
					<span class="flex-1">
						Teammates can run the agent
						<span class="block text-xs text-muted-foreground">{thread.trusted ? 'Their @agent posts run right away' : 'Their @agent posts wait for your approval'}</span>
					</span>
				</MenuItem>
			{/if}
		{/if}
	{/snippet}
</Menu>
