<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import MessageCircleQuestionIcon from '@lucide/svelte/icons/message-circle-question';
	import Refuse from '#lib/components/refuse.svelte';
	import RequestCard from '#lib/components/request-card.svelte';
	import Button from '#lib/ui/button.svelte';
	import Input from '#lib/ui/input.svelte';
	import { api } from '#lib/api.js';
	import { answerOf, draftOf, freeVotes, permissionOutcome, pick, questionsOf, typeOther, voters, type Draft } from '#lib/chat-text.js';
	import type { ItemOf } from '#lib/events.js';
	import { PermissionDecision } from '#lib/gen/banda/v1/banda_pb.js';
	import { threads, userName } from '#lib/threads.svelte.js';

	// The agent's clarifying questions (AskUserQuestion), inline in the chat. Everyone may vote; the owner's answer,
	// or a trusted teammate's, is what the agent gets.
	let {
		item,
		threadId,
		can,
		ownerName,
		act
	}: {
		item: ItemOf<'permission'>;
		threadId: string;
		can: boolean;
		ownerName: string;
		act: (call: Promise<unknown>) => Promise<boolean>;
	} = $props();

	const questions = $derived(questionsOf(item.req.inputJson));

	const mine = $derived(item.votes[threads.me?.id ?? '']);
	// What is picked and typed, by question: my vote until I change it.
	let changed = $state<Record<string, Draft>>({});
	const drafts = $derived(questions.map((q) => changed[q.question] ?? draftOf(q, mine)));
	const answers = $derived(Object.fromEntries(questions.map((q, i) => [q.question, answerOf(q, drafts[i].picks, drafts[i].other)])));
	const complete = $derived(questions.length > 0 && questions.every((q) => answers[q.question]));
	let busy = $state(false);

	async function send(call: Promise<unknown>) {
		busy = true;
		await act(call);
		busy = false;
	}
	const answer = (decision: PermissionDecision, message = '') =>
		send(api.permissionAnswer({ threadId, requestId: item.req.id, decision, message, answers: decision === PermissionDecision.ALLOW ? answers : {} }));
	const vote = () => send(api.permissionVote({ threadId, requestId: item.req.id, answers }));
</script>

<RequestCard
	label="Question"
	icon={MessageCircleQuestionIcon}
	outcome={item.resolved && permissionOutcome('AskUserQuestion', item.resolved, userName)}
	good={item.resolved?.decision === PermissionDecision.ALLOW}
>
	{#snippet title()}The agent asks {questions.length > 1 ? `${questions.length} questions` : 'a question'}{/snippet}
	{#each questions as q, i (i)}
		<fieldset class="space-y-1.5" disabled={!!item.resolved || busy}>
			<legend class="mb-1.5 flex items-baseline gap-2">
				{#if q.header}<span class="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">{q.header}</span>{/if}
				<span class="font-medium">{q.question}</span>
			</legend>
			{#if item.resolved}
				{#if item.resolved.answers[q.question]}<p class="flex items-center gap-1.5 pl-1"><CheckIcon class="size-3.5 text-success-foreground" /> {item.resolved.answers[q.question]}</p>{/if}
			{:else}
				{#each q.options as o, j (j)}
					{@const who = voters(item.votes, q, o.label).map(userName)}
					<label class="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 transition-colors hover:bg-muted/40 has-[:checked]:border-info/60 has-[:checked]:bg-info/10">
						<input
							type={q.multiSelect ? 'checkbox' : 'radio'}
							name="{item.req.id}:{q.question}"
							class="mt-0.5 accent-info"
							checked={drafts[i].picks.includes(o.label)}
							onchange={() => (changed[q.question] = pick(q, drafts[i], o.label))}
						/>
						<span class="min-w-0 flex-1">
							<span class="block">{o.label}</span>
							{#if o.description}<span class="block text-xs text-muted-foreground">{o.description}</span>{/if}
						</span>
						{#if who.length}<span class="shrink-0 text-xs text-muted-foreground" title="Votes">{who.join(', ')}</span>{/if}
					</label>
				{/each}
				<Input
					bind:value={() => drafts[i].other, (other) => (changed[q.question] = typeOther(q, drafts[i], other))}
					placeholder="Other…"
					aria-label="Other answer: {q.header || q.question}"
				/>
				{#each freeVotes(item.votes, q) as v (v.user)}<p class="pl-1 text-xs text-muted-foreground">{userName(v.user)}: {v.answer}</p>{/each}
			{/if}
		</fieldset>
	{/each}

	{#if !item.resolved && can}
		<div class="flex flex-wrap items-center gap-2">
			<Button size="sm" variant="attention" disabled={busy || !complete} onclick={() => answer(PermissionDecision.ALLOW)}><CheckIcon /> Send answers</Button>
			<Refuse no="Decline" hint="Why not (optional)" {busy} onno={(note) => answer(PermissionDecision.DENY, note)} />
		</div>
	{:else if !item.resolved}
		<div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
			<Button size="sm" variant="outline" disabled={busy || !complete} onclick={vote}>{mine ? 'Change vote' : 'Vote'}</Button>
			<span>{mine ? 'Your vote is in.' : 'Your vote shows here;'} {ownerName} sends the answer.</span>
		</div>
	{/if}
</RequestCard>
