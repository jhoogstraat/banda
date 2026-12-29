<script lang="ts">
	import { untrack } from 'svelte';
	import { api } from '#lib/api.js';
	import Input from '#lib/ui/input.svelte';
	import { Status, type Thread } from '#lib/gen/banda/v1/banda_pb.js';
	import { projects } from '#lib/threads.svelte.js';
	import Button from '#lib/ui/button.svelte';
	import FormDialog from '#lib/ui/form-dialog.svelte';
	import { noRepo } from '#lib/projects.js';

	// Gives the owner's thread without a repository one, or changes or removes one whose checkout failed (prefilled).
	// The environment restarts on it.
	let { thread, onclose }: { thread: Thread; onclose: () => void } = $props();

	let repoUrl = $state(untrack(() => thread.repoUrl));
	let baseBranch = $state(untrack(() => thread.baseBranch || 'main'));
	const known = $derived(projects().filter((url) => url !== noRepo));
	const working = $derived(thread.status === Status.WORKING);

	const save = (url: string) => api.addRepository({ threadId: thread.id, repoUrl: url, baseBranch: baseBranch.trim() });
</script>

<FormDialog
	title={thread.repoUrl ? 'Change the repository' : 'Add a repository'}
	note={thread.repoUrl
		? "Its checkout failed and left the agent's folder untouched. Correct the URL or base branch to try again, or remove the repository to go on without one."
		: "The environment restarts with the agent's folder as a checkout of this thread's own branch. The files already in it are kept as uncommitted changes, and from then on its work is pushed like any thread's."}
	action={thread.repoUrl ? 'Change repository' : 'Add repository'}
	ready={!!repoUrl.trim() && !working}
	run={() => save(repoUrl.trim())}
	{onclose}
>
	<Input bind:value={repoUrl} list="repo-dialog-known" placeholder="https://github.com/org/repo.git" aria-label="Repository URL" />
	<datalist id="repo-dialog-known">
		{#each known as url (url)}<option value={url}></option>{/each}
	</datalist>
	<Input bind:value={baseBranch} placeholder="main" aria-label="Base branch" />
	{#if working}<p class="text-muted-foreground">The agent is working: add it once its turn has ended.</p>{/if}
	{#snippet more(go)}
		{#if thread.repoUrl}<Button variant="outline" onclick={() => go(() => save(''))}>Remove the repository</Button>{/if}
	{/snippet}
</FormDialog>
