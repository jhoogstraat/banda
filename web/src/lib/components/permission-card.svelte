<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import ClipboardListIcon from '@lucide/svelte/icons/clipboard-list';
	import HandIcon from '@lucide/svelte/icons/hand';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import Markdown from '#lib/chat/markdown.svelte';
	import Parameters from '#lib/components/parameters.svelte';
	import Refuse from '#lib/components/refuse.svelte';
	import RequestCard from '#lib/components/request-card.svelte';
	import Button from '#lib/ui/button.svelte';
	import Textarea from '#lib/ui/textarea.svelte';
	import { api } from '#lib/api.js';
	import { permissionOutcome } from '#lib/chat-text.js';
	import type { ItemOf } from '#lib/events.js';
	import { PermissionDecision, PermissionMode } from '#lib/gen/banda/v1/banda_pb.js';
	import { changedInput, editable, narrowRule, ruleLabel } from '#lib/permissions.js';
	import { userName } from '#lib/threads.svelte.js';
	import { asked, diff, input, rel, text } from '#lib/tools.js';

	// The agent asking before a tool call, inline in the chat. The owner answers, or anyone once teammates are trusted;
	// a plan (ExitPlanMode) only the owner approves, choosing how the agent works from then on. The owner may change a
	// command or an edit before allowing it, and "always allow" offers a narrower rule than the whole tool where one fits.
	let {
		item,
		threadId,
		owner,
		can,
		ownerName,
		act
	}: {
		item: ItemOf<'permission'>;
		threadId: string;
		owner: boolean;
		can: boolean;
		ownerName: string;
		act: (call: Promise<unknown>) => Promise<boolean>;
	} = $props();

	// The input it asks to run with, or ran with if the answer changed it.
	const tool = $derived(asked(item));
	const name = $derived(item.req.toolName);
	const plan = $derived(name === 'ExitPlanMode');
	const args = $derived(input(tool));
	const edits = $derived(diff(tool));
	const rule = $derived(narrowRule(name, args));
	const field = $derived(editable[name]);
	const good = $derived(item.resolved?.decision === PermissionDecision.ALLOW || item.resolved?.decision === PermissionDecision.ALLOW_ALWAYS);
	let busy = $state(false);
	let editing = $state(false);
	let draft = $state('');

	async function answer(decision: PermissionDecision, mode = PermissionMode.UNSPECIFIED, rule = '', message = '') {
		busy = true;
		const updatedInputJson = editing && decision !== PermissionDecision.DENY ? changedInput(name, item.req.inputJson, draft) : '';
		await act(api.permissionAnswer({ threadId, requestId: item.req.id, decision, message, mode, rule, updatedInputJson }));
		busy = false;
	}
</script>

<RequestCard label={plan ? 'Plan' : `Permission for ${name}`} icon={plan ? ClipboardListIcon : HandIcon} waitsFor={can ? '' : `${ownerName} to answer`} outcome={item.resolved && permissionOutcome(name, item.resolved, userName)} {good}>
	{#snippet title()}{#if plan}The agent has a plan and asks to start working{:else}The agent asks to use {name}{/if}{/snippet}
	{#if item.req.reason && !plan}<p class="text-xs text-muted-foreground">{item.req.reason}</p>{/if}

	{#if plan}
		<div class="max-h-96 overflow-auto rounded-md bg-muted/30 px-3 py-2">
			<Markdown text={text(args.plan) || 'See the plan above.'} />
		</div>
	{:else if editing && !item.resolved}
		{#if field !== 'command'}<p class="font-mono text-xs text-muted-foreground">{rel(args.file_path)}</p>{/if}
		<Textarea bind:value={draft} aria-label={field === 'command' ? 'Command' : 'New text'} class="min-h-20 font-mono" />
	{:else if name === 'Bash'}
		<pre class="overflow-x-auto rounded-md bg-muted/50 p-3 font-mono text-xs whitespace-pre-wrap"><span class="text-muted-foreground">$</span> {text(args.command)}</pre>
	{:else if edits}
		<p class="font-mono text-xs text-muted-foreground">{rel(args.file_path)}</p>
		<pre class="max-h-72 overflow-auto rounded-md bg-muted/30 py-1 font-mono text-xs leading-5">{#each edits as line, i (i)}<div
					class="px-3 {line[0] === '+' ? 'bg-diff-add/15 text-diff-add-foreground' : line[0] === '-' ? 'bg-diff-del/15 text-diff-del-foreground' : 'text-muted-foreground'}">{line === '@@' ? '⋯' : line || ' '}</div>{/each}</pre>
	{:else}
		<Parameters input={args} />
	{/if}

	{#if !item.resolved && can}
		<div class="flex flex-wrap items-center gap-2">
			{#if plan}
				<Button size="sm" variant="attention" disabled={busy} onclick={() => answer(PermissionDecision.ALLOW, PermissionMode.ACCEPT_EDITS)}><CheckIcon /> Approve, accept edits</Button>
				<Button size="sm" variant="outline" disabled={busy} onclick={() => answer(PermissionDecision.ALLOW, PermissionMode.ASK)}>Approve, ask before each edit</Button>
			{:else}
				<Button size="sm" variant="attention" disabled={busy} onclick={() => answer(PermissionDecision.ALLOW)}><CheckIcon /> {editing ? 'Allow with changes' : 'Allow once'}</Button>
				{#if rule}<Button size="sm" variant="outline" disabled={busy} onclick={() => answer(PermissionDecision.ALLOW_ALWAYS, undefined, rule)}>Always allow {ruleLabel(rule)}</Button>{/if}
				<Button size="sm" variant="outline" disabled={busy} onclick={() => answer(PermissionDecision.ALLOW_ALWAYS)}>Always allow {name} in this thread</Button>
			{/if}
			<Refuse no={plan ? 'Keep planning' : 'Deny'} hint={plan ? 'What to change (optional)' : 'Reason (optional)'} {busy} onno={(note) => answer(PermissionDecision.DENY, undefined, undefined, note)}>
				{#if owner && field && !editing}
					<Button size="sm" variant="ghost" disabled={busy} onclick={() => ((draft = text(args[field])), (editing = true))}><PencilIcon /> Edit</Button>
				{/if}
			</Refuse>
		</div>
	{/if}
</RequestCard>
