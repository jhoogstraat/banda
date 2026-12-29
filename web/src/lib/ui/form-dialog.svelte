<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import { ConnectError } from '@connectrpc/connect';
	import Button from './button.svelte';
	import Dialog from './dialog.svelte';

	// A dialog that asks and does one thing: it closes once `run` is done, and says why when that fails.
	let {
		action,
		run,
		ready = true,
		harmful = false,
		onclose,
		children,
		failed,
		more,
		...rest
	}: {
		/** The button's text. */
		action: string;
		run: () => unknown;
		/** What is asked for has been filled in. */
		ready?: boolean;
		harmful?: boolean;
		children?: Snippet;
		/** Under why it failed. */
		failed?: Snippet<[error: string]>;
		/** Next to the button; `go` runs something else in its place. */
		more?: Snippet<[go: (run: () => unknown) => void]>;
	} & Omit<ComponentProps<typeof Dialog>, 'footer' | 'children'> = $props();

	const id = $props.id();
	let busy = $state(false);
	let error = $state('');

	async function go(run: () => unknown) {
		if (busy) return;
		busy = true;
		error = '';
		try {
			await run();
			onclose();
		} catch (e) {
			error = ConnectError.from(e).rawMessage;
		}
		busy = false;
	}
</script>

<Dialog {onclose} {...rest}>
	<form {id} class="flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), ready && go(run))}>
		{@render children?.()}
		{#if error}
			<p role="alert" class="text-destructive">{error}</p>
			{@render failed?.(error)}
		{/if}
	</form>
	{#snippet footer()}
		{@render more?.(go)}
		<Button type="submit" form={id} variant={harmful ? 'destructive' : 'default'} disabled={busy || !ready}>{action}</Button>
	{/snippet}
</Dialog>
