<script lang="ts">
	// One item of a thread's chat (see events.ts).
	import type { Component } from 'svelte';
	import AppWindowIcon from '@lucide/svelte/icons/app-window';
	import CheckIcon from '@lucide/svelte/icons/check';
	import KeyRoundIcon from '@lucide/svelte/icons/key-round';
	import Chevron from '#lib/ui/chevron.svelte';
	import CircleMinusIcon from '@lucide/svelte/icons/circle-minus';
	import CloudOffIcon from '@lucide/svelte/icons/cloud-off';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import FoldVerticalIcon from '@lucide/svelte/icons/fold-vertical';
	import GitBranchPlusIcon from '@lucide/svelte/icons/git-branch-plus';
	import GitForkIcon from '@lucide/svelte/icons/git-fork';
	import GitMergeConflictIcon from '@lucide/svelte/icons/git-merge-conflict';
	import ArrowLeftRightIcon from '@lucide/svelte/icons/arrow-left-right';
	import PencilLineIcon from '@lucide/svelte/icons/pencil-line';
	import SendIcon from '@lucide/svelte/icons/send';
	import XCircleIcon from '@lucide/svelte/icons/x-circle';
	import XIcon from '@lucide/svelte/icons/x';
	import LoaderIcon from '@lucide/svelte/icons/loader';
	import Markdown from '#lib/chat/markdown.svelte';
	import CopyText from '#lib/components/copy-text.svelte';
	import ForgeAction from '#lib/components/forge-action.svelte';
	import MentionText from '#lib/components/mention-text.svelte';
	import Files from '#lib/chat/files.svelte';
	import PermissionCard from '#lib/components/permission-card.svelte';
	import QuestionCard from '#lib/components/question-card.svelte';
	import Refuse from '#lib/components/refuse.svelte';
	import RequestCard from '#lib/components/request-card.svelte';
	import StatusDot from '#lib/components/status-dot.svelte';
	import ToolSteps from '#lib/components/tool-steps.svelte';
	import UserAvatar from '#lib/components/user-avatar.svelte';
	import Button from '#lib/ui/button.svelte';
	import Fold from '#lib/ui/fold.svelte';
	import { api } from '#lib/api.js';
	import { clock, handoffOutcome, lineText, loginNeeded, mentionLine, noPush, requestOutcome, switchText } from '#lib/chat-text.js';
	import { tone, where, type Comment } from '#lib/diff.js';
	import type { Item, ItemOf } from '#lib/events.js';
	import { forgeAction } from '#lib/forge.js';
	import { AutoPushState, SetupState, Status, type Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { mayAnswer } from '#lib/permissions.js';
	import { threads, userName } from '#lib/threads.svelte.js';
	import { checkStates, pullStates } from '#lib/pullrequest-looks.js';
	import { exactly } from '#lib/format.js';

	let {
		item,
		threadId,
		thread,
		owner,
		act,
		waiting = [],
		onreveal,
		onlogin,
		onshow,
		ondraft,
		onsend
	}: {
		item: Item;
		threadId: string;
		thread?: Thread;
		owner: boolean;
		act: (call: Promise<unknown>) => Promise<boolean>;
		// The turn requests still waiting for the owner, oldest first.
		waiting?: Item[];
		onreveal: (c: Comment) => void;
		onlogin: () => void;
		// Opens a tab of the right pane: "diff", or "browser" on a port. Without it (no pane) the chat has no such links.
		onshow?: (tab: string, port?: number) => void;
		// Puts a proposal into the owner's composer. Without it (no composer) proposals have no "Use as draft".
		ondraft?: (m: ItemOf<'message'>) => void;
		// Sends a proposal to the agent as it is, as the owner's own message.
		onsend?: (m: ItemOf<'message'>) => Promise<boolean>;
	} = $props();

	let sending = $state(false);
	async function sendProposal(m: ItemOf<'message'>) {
		if (sending) return;
		sending = true;
		const calm = new Promise((r) => setTimeout(r, 600)); // the second click of a double click must not send it again
		if (await onsend!(m)) await calm;
		sending = false;
	}

	const may = $derived(!!thread && item.kind === 'permission' && mayAnswer(thread, threads.me?.id, item.req.toolName));

	// Approves the waiting requests in the order they were posted; stops at the first that fails.
	async function approveAll() {
		for (const r of waiting) if (r.kind !== 'request' || !(await act(api.resolveTurn({ threadId, requestSeq: r.seq, approve: true })))) return;
	}
	const folded = $state<Record<number, boolean>>({}); // the code of review comments

	// A quiet line about another thread, the pull request or a port.
	const mention = $derived(mentionLine(item, userName, threadId));
	function lookOf(item: Item): [Component<{ class?: string }>, string?] {
		if (item.kind === 'overlap') return [GitMergeConflictIcon, 'text-warning-foreground'];
		if (item.kind === 'portOpened') return [AppWindowIcon];
		if (item.kind === 'forkNote') return [GitForkIcon];
		if (item.kind !== 'pullRequestChanged') return [GitBranchPlusIcon];
		const p = item.value.pullRequest!;
		const look = item.value.change.startsWith('checks_') ? checkStates[p.checks] : pullStates[p.state];
		return [look.icon, look.class];
	}
</script>

{#snippet reviewCards(review: Comment[])}
	{#each review as c, j (j)}
		<div class="overflow-hidden rounded-lg border text-sm">
			<div class="flex items-center gap-1 bg-muted/40 px-2 py-1 text-xs">
				<button type="button" class="rounded p-0.5 hover:bg-muted" aria-label="Toggle the code" aria-expanded={!folded[j]} onclick={() => (folded[j] = !folded[j])}>
					<Chevron open={!folded[j]} class="text-muted-foreground" />
				</button>
				<button class="min-w-0 truncate font-mono hover:underline" title="Show in the diff" onclick={() => onreveal(c)}>{where(c)}</button>
			</div>
			{#if !folded[j]}
				<pre class="max-h-48 overflow-auto border-t py-1 font-mono text-xs leading-5">{#each c.code.split('\n') as line}<div class="px-3 {tone(line)}">{line || ' '}</div>{/each}</pre>
			{/if}
			<p class="border-t px-3 py-2 whitespace-pre-wrap"><MentionText text={c.body} /></p>
		</div>
	{/each}
{/snippet}

{#snippet time(at: Item['time'])}<time class="shrink-0 text-xs whitespace-nowrap text-muted-foreground" title={exactly(at)}>{clock(at)}</time>{/snippet}

{#snippet switched(s: ItemOf<'message'>['modelSwitch'])}
	{#if s}<p class="text-xs wrap-break-word text-muted-foreground" title="The agent runs on this from this message on"><span class="sr-only">Agent settings changed: </span>{switchText(s)}</p>{/if}
{/snippet}

{#snippet divider(text: string, tone = 'text-muted-foreground', link?: [string, () => void])}
	<div class="flex items-center gap-3 text-xs {tone}">
		<div class="h-px min-w-4 flex-1 bg-border"></div>
		<span class="text-center">{text}{#if link}{' · '}<button class="font-medium text-foreground underline-offset-4 hover:underline pointer-coarse:py-2.5" onclick={link[1]}>{link[0]}</button>{/if}</span>
		<div class="h-px min-w-4 flex-1 bg-border"></div>
	</div>
{/snippet}

{#if item.kind === 'message'}
	{@const name = userName(item.actor)}
	<!-- On a subscription a teammate's @agent post starts nothing (Anthropic's terms): it proposes a prompt, which only the
	     owner can send as theirs, as it is or edited in their own composer. The API records it when the post is stored. -->
	{@const proposal = item.proposal}
	<div class="flex gap-3">
		<UserAvatar {name} class="mt-0.5 size-7" />
		<div class="min-w-0 flex-1 space-y-1">
			<div class="flex flex-wrap items-baseline gap-x-2">
				{#if item.actor.startsWith('agent:')}
					<span class="text-sm font-medium">{name}</span>
				{:else}
					<a href="/u/{item.actor}" class="text-sm font-medium hover:underline">{name}</a>
				{/if}
				{#if proposal}<span class="text-xs text-muted-foreground">suggests a prompt</span>{/if}
				{#if item.teamOnly}
					<span class="text-xs whitespace-nowrap text-info-foreground" title="Only people see this message. The agent only sees @agent messages."><EyeOffIcon class="mr-1 inline size-3 align-[-0.125em]" />Hidden from agent</span>
				{/if}
				{@render time(item.time)}
			</div>
			{#if item.text || proposal}
				{@const draftable = proposal && owner && ondraft}
				<!-- A proposal hasn't gone to the agent yet, so for everyone it reads as a draft: dashed and unfilled. -->
				<!-- What only people see is tinted and framed in every theme, also where a prompt has no bubble. -->
				{@const look = proposal
					? 'border border-dashed border-muted-foreground/40'
					: item.teamOnly
						? 'border border-info/30 bg-info/10'
						: 'bg-secondary logbook:bg-transparent logbook:px-0'}
				<!-- Padding, not margin: the chat clips each item at its box (content-visibility), and the buttons hang below the bubble. -->
				<div class="is-user {draftable ? 'pb-5' : ''}">
					<!-- The buttons straddle the bubble's bottom border at its right edge, so they belong to this message; pb-7 keeps the
					     bubble's last line clear of what they reach inside (14px, 22px under a finger), min-w-58 holds both. -->
					<div class="relative w-fit max-w-full">
						<p class="rounded-lg px-4 pt-3 text-sm whitespace-pre-wrap {look} {draftable ? 'min-w-58 pb-7' : 'pb-3'}">{#if item.text}<MentionText text={item.text} />{:else}<span class="text-muted-foreground">The {item.review.length ? 'comments' : 'files'} below</span>{/if}</p>
						{#if draftable}
							<div class="absolute right-3 -bottom-3.5 flex gap-1.5">
								<Button
									size="xs"
									variant="outline"
									class="relative h-7 rounded-full px-2.5 shadow-sm before:absolute before:inset-x-0 before:-inset-y-1.5 dark:border-muted-foreground/30 dark:bg-background dark:hover:bg-muted"
									title="Put it in your message box to edit and send as yours"
									onclick={() => ondraft!(item)}
								>
									<PencilLineIcon /> Use as draft
								</Button>
								{#if onsend}
									<!-- Its own ground: while it can't be used it is half transparent, over the bubble's border. -->
									<span class="flex rounded-full bg-background">
										<Button
											size="xs"
											class="relative h-7 rounded-full px-2.5 shadow-sm before:absolute before:inset-x-0 before:-inset-y-1.5"
											title="Send it to the agent as it is, as your own message"
											disabled={sending || thread?.status === Status.STARTING}
											aria-busy={sending}
											onclick={() => sendProposal(item)}
										>
											{#if sending}<LoaderIcon class="animate-spin" />{:else}<SendIcon />{/if} Send
										</Button>
									</span>
								{/if}
							</div>
						{/if}
					</div>
				</div>
			{/if}
			{#if item.attachments.length}<Files files={item.attachments.map(({ id, name, mediaType, size }) => ({ url: `/files/${id}`, name, type: mediaType, size }))} />{/if}
			{@render reviewCards(item.review)}
			{@render switched(item.modelSwitch)}
		</div>
	</div>
{:else if item.kind === 'request'}
	{@const name = userName(item.actor)}
	<RequestCard label="{name} asks the agent" who={name} waits={!item.resolved} waitsFor={item.resolved || owner ? '' : `${userName(thread?.ownerId ?? '')} to approve`}>
		{#snippet title()}{name} asks the agent{/snippet}
		{#snippet end()}{@render time(item.time)}{/snippet}
		{#if item.text}<p class="whitespace-pre-wrap"><MentionText text={item.text} /></p>{/if}
		{#if item.attachments.length}<Files files={item.attachments.map(({ id, name, mediaType, size }) => ({ url: `/files/${id}`, name, type: mediaType, size }))} />{/if}
		{@render reviewCards(item.review)}
		{#if item.resolved}
			<p class="text-xs text-muted-foreground">{requestOutcome(item.resolved, userName)}</p>
			{@render switched(item.resolved.modelSwitch)}
		{:else if owner}
			<div class="flex flex-wrap items-center gap-2">
				<Button size="sm" variant="attention" onclick={() => act(api.resolveTurn({ threadId, requestSeq: item.seq, approve: true }))}><CheckIcon /> Approve</Button>
				{#if waiting.length > 1 && item === waiting.at(-1)}
					<Button size="sm" variant="outline" onclick={approveAll}>Approve all ({waiting.length})</Button>
				{/if}
				<Refuse no="Decline" hint="Why not? Sent with the decline." onno={(note) => act(api.resolveTurn({ threadId, requestSeq: item.seq, note }))} />
			</div>
			<p class="text-xs text-muted-foreground">Runs on your API key, in this thread’s environment.</p>
		{/if}
	</RequestCard>
{:else if item.kind === 'permission' && item.req.toolName === 'AskUserQuestion'}
	<QuestionCard {item} {threadId} can={may} ownerName={userName(thread?.ownerId ?? '')} {act} />
{:else if item.kind === 'handoff'}
	{@const from = userName(item.actor)}
	{@const to = userName(item.offer.toUserId)}
	{@const r = item.resolved}
	{@const open = !r && thread?.handoffTo === item.offer.toUserId}
	<RequestCard label="Handoff to {to}" icon={ArrowLeftRightIcon} waits={open} waitsFor={open && threads.me?.id !== item.offer.toUserId ? `${to} to accept` : ''}>
		{#snippet title()}{from} handed this thread to {to}{/snippet}
		{#snippet end()}{@render time(item.time)}{/snippet}
		{#if item.offer.note}<p class="whitespace-pre-wrap"><MentionText text={item.offer.note} /></p>{/if}
		{#if item.offer.noBriefing}<p class="text-xs text-muted-foreground">No briefing: {item.offer.noBriefing}.</p>{/if}
		{#if r}
			<p class="text-xs text-muted-foreground">{handoffOutcome(item.offer, r, userName)}</p>
		{:else if open && threads.me?.id === item.offer.toUserId}
			{@const briefing = thread?.status === Status.WORKING}
			<div class="flex flex-wrap items-center gap-2">
				<Button size="sm" variant="attention" disabled={briefing} onclick={() => act(api.handoffAnswer({ threadId, accept: true }))}><CheckIcon /> Accept</Button>
				<Button size="sm" variant="outline" onclick={() => act(api.handoffAnswer({ threadId }))}><XIcon /> Decline</Button>
				{#if briefing}<span class="flex items-center gap-2 text-xs text-muted-foreground"><LoaderIcon class="size-3 shrink-0 animate-spin" /> The agent is writing your briefing</span>{/if}
			</div>
			<p class="text-xs text-muted-foreground">
				Its next turns run on your Claude subscription, with your secrets. The files and hooks in its environment come from {from}’s agent
				and will run with your accounts.
			</p>
		{:else if open && owner}
			<Button size="sm" variant="outline" onclick={() => act(api.handoffAnswer({ threadId }))}><XIcon /> Cancel handoff</Button>
		{/if}
	</RequestCard>
{:else if item.kind === 'permission'}
	<PermissionCard {item} {threadId} {owner} can={may} ownerName={userName(thread?.ownerId ?? '')} {act} />
{:else if item.kind === 'text'}
	<div class="group/reply">
		<Markdown text={item.text} class="font-prose text-sm" />
		<CopyText text={item.text} label="Copy this reply" class="opacity-0 group-hover/reply:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" />
	</div>
{:else if item.kind === 'steps'}
	<ToolSteps steps={item.steps} />
{:else if item.kind === 'turn'}
	{#if item.turn.isError}
		{@render divider(lineText(item, userName), 'text-destructive')}
	{:else}
		{@render divider(lineText(item, userName), undefined, item.diff && onshow ? ['View diff', () => onshow('diff')] : undefined)}
	{/if}
{:else if mention}
	{@const [Icon, look] = lookOf(item)}
	{@const inPane = item.kind === 'pullRequestChanged' ? (['View', 'pull'] as const) : item.kind === 'portOpened' ? (['Open preview', 'browser', item.value.port] as const) : undefined}
	{@const href = inPane ? undefined : mention.href}
	<svelte:element this={href ? 'a' : 'div'} {href} class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground {href ? 'hover:text-foreground' : ''}">
		<Icon class="size-3.5 shrink-0 {look}" />
		{#if item.kind === 'lineageUpdate'}<StatusDot status={item.value.status} />{/if}
		<span class="truncate">{mention.before}{#if mention.subject}<span class="font-medium text-foreground">{mention.subject}</span>{/if}{mention.after}</span>
		{#if inPane && onshow}
			<button class="shrink-0 font-medium text-foreground underline-offset-4 hover:underline pointer-coarse:py-2.5" onclick={() => onshow(inPane[1], inPane[2])}>{inPane[0]}</button>
		{/if}
	</svelte:element>
{:else if item.kind === 'notice' && item.value.text.startsWith('No identity tokens:')}
	<!-- Workload identity refused for the owner (internal/api/identity.go): a calm line, as for a push that can't happen. -->
	<div class="flex items-start gap-2 text-xs text-warning-foreground">
		<KeyRoundIcon class="mt-px size-3.5 shrink-0" />
		<span class="min-w-0 flex-1">{item.value.text}</span>
	</div>
{:else if item.kind === 'notice' && item.value.text.startsWith('Context compacted')}
	<!-- Claude Code summarized the conversation (cmd/runner/claude.go, compact_boundary): a quiet line, nothing to do. -->
	<div class="flex items-center gap-2 text-xs text-muted-foreground">
		<FoldVerticalIcon class="size-3.5 shrink-0" />
		<span class="min-w-0 flex-1">{item.value.text}</span>
	</div>
{:else if item.kind === 'notice'}
	<div class="rounded-lg border px-4 py-3 text-sm {loginNeeded(item.value.text) ? 'border-attention/40 bg-attention/5 highlighter:border-border highlighter:bg-card' : 'border-warning/40 bg-warning/10'}">
		<Markdown text={item.value.text} />
		{#if owner && loginNeeded(item.value.text)}
			<Button size="sm" variant={threads.loginNeeded ? 'attention' : 'outline'} class="mt-2" onclick={onlogin}>Log in to Claude Code</Button>
		{/if}
	</div>
{:else if item.kind === 'setup'}
	<div>
		{#each item.steps as step (step.id)}
			{@const failed = step.state === SetupState.FAILED}
			<Fold class={failed ? '' : 'text-muted-foreground'} disabled={!step.output}>
				{#snippet head(open)}
					{#if step.state === SetupState.DONE}
						<CheckIcon class="size-3.5 shrink-0 text-success-foreground" />
					{:else if failed}
						<XCircleIcon class="size-3.5 shrink-0 text-destructive" />
					{:else if step.state === SetupState.SKIPPED}
						<CircleMinusIcon class="size-3.5 shrink-0" />
					{:else}
						<LoaderIcon class="size-3.5 shrink-0 animate-spin text-muted-foreground" />
					{/if}
					<span class="min-w-0 flex-1 truncate">{step.title}{step.state === SetupState.SKIPPED ? ' (skipped)' : ''}</span>
					{#if step.output}
						<Chevron {open} class="text-muted-foreground" />
					{/if}
				{/snippet}
				<pre
					class="my-1 max-h-64 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap {failed
						? 'bg-destructive/10 text-destructive'
						: 'bg-muted/50'}">{step.output}</pre>
			</Fold>
		{/each}
	</div>
{:else if item.kind === 'autoPush' && item.value.state === AutoPushState.UNAVAILABLE}
	{@const { says, action } = noPush(item.value.detail)}
	<!-- Only the owner can fix it, so only the owner is told, once (see events.ts). -->
	{#if owner}
		<div class="flex items-center gap-2 text-xs text-warning-foreground">
			<CloudOffIcon class="size-3.5 shrink-0" />
			<span class="min-w-0 flex-1">{says}</span>
			{#if action && !forgeAction(item.value.detail)}
				<Button size="xs" variant="outline" href={action.href}>{action.label}</Button>
			{:else}
				<ForgeAction message={item.value.detail} thread={thread ?? { id: threadId, repoUrl: '' }} />
			{/if}
		</div>
	{/if}
{:else if item.kind === 'autoPush'}
	{@render divider(lineText(item, userName), item.value.state === AutoPushState.PUSHED ? 'text-muted-foreground' : 'text-warning-foreground')}
{:else}
	<!-- The kinds that are only a sentence (see lineText). -->
	{@render divider(lineText(item, userName))}
{/if}
