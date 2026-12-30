<script lang="ts">
	import { untrack } from 'svelte';
	import ForgeAction from '#lib/components/forge-action.svelte';
	import PullRequestLabels from '#lib/components/pull-request-labels.svelte';
	import ReviewerInput from '#lib/components/reviewer-input.svelte';
	import { api } from '#lib/api.js';
	import type { PullRequestChoicesResponse, Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { logins, noun } from '#lib/pullrequests.js';
	import Button from '#lib/ui/button.svelte';
	import FormDialog from '#lib/ui/form-dialog.svelte';
	import Input from '#lib/ui/input.svelte';
	import Textarea from '#lib/ui/textarea.svelte';

	// The owner opens a pull request for the thread's pushed branch, prefilled from the thread's title and the
	// agent's last reply (summary), with reviewers and labels from the repository's lists, or links the one
	// already open for the branch.
	let { thread, summary, onclose }: { thread: Thread; summary: string; onclose: () => void } = $props();

	let title = $state(untrack(() => thread.title));
	let typed = $state<string>(); // until then the summary, which comes with the chat: that may still be loading
	const body = $derived(typed ?? summary);
	let draft = $state(false);
	let reviewers = $state('');
	let labels = $state<string[]>([]);
	// Without them reviewers are typed and labels can't be added.
	let choices = $state<PullRequestChoicesResponse>();
	const threadId = untrack(() => thread.id);
	api.pullRequestChoices({ threadId }).then((c) => (choices = c), () => {});
	const what = $derived(noun(thread.forge));
</script>

<FormDialog
	title="Open a {what}"
	action="Create {what}"
	ready={!!title.trim()}
	run={() => api.pullRequestCreate({ threadId, title, body, draft, reviewers: logins(reviewers), labels })}
	{onclose}
	class="sm:max-w-xl"
>
	{#snippet note()}
		<code class="text-xs">{thread.branch}</code> into <code class="text-xs">{thread.baseBranch}</code>, opened with your token.
	{/snippet}
	<label class="grid gap-1.5 font-medium">Title <Input bind:value={title} required /></label>
	<label class="grid gap-1.5 font-medium">
		Description <Textarea bind:value={() => body, (v) => (typed = v)} rows={10} class="max-h-[50vh] font-mono text-xs font-normal" placeholder="Markdown" />
	</label>
	<label class="flex items-center gap-2"><input type="checkbox" bind:checked={draft} class="size-4 accent-primary" /> Open as a draft</label>
	<div class="grid gap-1.5">
		<p class="font-medium">Reviewers</p>
		<ReviewerInput bind:value={reviewers} choices={choices?.reviewers ?? []} id="pr-create-reviewer-choices" />
	</div>
	<PullRequestLabels
		{labels}
		choices={choices?.labels ?? []}
		editable
		onadd={(l) => (labels = [...labels, l])}
		onremove={(l) => (labels = labels.filter((x) => x !== l))}
	/>
	{#snippet failed(error)}<ForgeAction message={error} {thread} size="sm" />{/snippet}
	{#snippet more(go)}
		<Button variant="ghost" class="sm:mr-auto" onclick={() => go(() => api.pullRequestLink({ threadId }))}>Link the open one for this branch</Button>
	{/snippet}
</FormDialog>
