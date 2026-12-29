<script lang="ts">
	import { timestampDate } from '@bufbuild/protobuf/wkt';
	import { settingsApi } from '#lib/api.js';
	import { confirmAction } from '#lib/components/confirm-dialog.svelte';
	import type { SecretInfo } from '#lib/gen/banda/v1/banda_pb.js';
	import { userName } from '#lib/threads.svelte.js';
	import Button from '#lib/ui/button.svelte';
	import Input from '#lib/ui/input.svelte';
	import { since } from '#lib/format.js';

	// Secrets in Settings: my own, or the team's (`team`), which anyone may replace or delete. Values are write-only.
	// `act` runs a change and says whether it worked; `name` fills in the form to add one.
	let { secrets, team = false, act, name = '' }: { secrets: SecretInfo[]; team?: boolean; act: (change: Promise<unknown>) => Promise<boolean>; name?: string } = $props();

	let value = $state('');
	let replacing = $state('');
	let newValue = $state('');
	const valid = $derived(/^[A-Z_][A-Z0-9_]*$/.test(name));

	async function add(e: SubmitEvent) {
		e.preventDefault();
		const change = valid
			? settingsApi.setSecret({ name, value, team })
			: Promise.reject(new Error('Names are environment variables: capital letters, digits and _, not starting with a digit.'));
		if (await act(change)) name = value = '';
	}

	async function replace(e: SubmitEvent) {
		e.preventDefault();
		if (await act(settingsApi.setSecret({ name: replacing, value: newValue, team }))) replacing = newValue = '';
	}

	async function remove(name: string) {
		const ask = {
			title: `Delete the ${team ? 'team ' : ''}secret ${name}?`,
			body: `${team ? 'Everyone’s environments' : 'Environments'} started afterwards won't have it.`,
			action: 'Delete secret'
		};
		if (await confirmAction(ask)) act(settingsApi.deleteSecret({ name, team }));
	}
</script>

<div class="divide-y rounded-lg border">
	{#each secrets as s (s.name)}
		<div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
			<span class="min-w-0 truncate font-mono text-sm">{s.name}</span>
			<span class="text-xs text-muted-foreground" title={s.updatedAt && timestampDate(s.updatedAt).toLocaleString()}>
				set{team ? ` by ${userName(s.updatedBy)}` : ''} · {since(s.updatedAt)}
			</span>
			{#if replacing === s.name}
				<form class="flex w-full gap-2" onsubmit={replace}>
					<!-- svelte-ignore a11y_autofocus -->
					<Input type="password" autocomplete="off" aria-label="New value of {s.name}" placeholder="New value" autofocus bind:value={newValue} />
					<Button type="submit" size="sm">Save</Button>
					<Button size="sm" variant="ghost" onclick={() => (replacing = newValue = '')}>Cancel</Button>
				</form>
			{:else}
				<div class="ml-auto flex gap-1">
					<Button size="sm" variant="ghost" aria-label="Replace {s.name}" onclick={() => ((replacing = s.name), (newValue = ''))}>Replace</Button>
					<Button size="sm" variant="ghost" class="text-destructive" aria-label="Delete {s.name}" onclick={() => remove(s.name)}>Delete</Button>
				</div>
			{/if}
		</div>
	{/each}
	<form class="flex flex-wrap gap-2 p-4" onsubmit={add}>
		<Input class="w-48 flex-auto font-mono" aria-label="Name" placeholder="NAME" autocomplete="off" aria-invalid={!!name && !valid} bind:value={name} />
		<Input class="w-48 flex-[2_1_12rem]" type="password" autocomplete="off" aria-label="Value" placeholder="value" bind:value />
		<Button type="submit" size="sm" disabled={!name || !value}>Add</Button>
	</form>
</div>
