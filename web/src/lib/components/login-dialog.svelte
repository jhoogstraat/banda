<script lang="ts">
	import Terminal from '#lib/components/terminal.svelte';
	import { LoginAction } from '#lib/gen/banda/v1/banda_pb.js';
	import Dialog from '#lib/ui/dialog.svelte';

	// The harness's login (or logout) command in the caller's login environment.
	let { action = LoginAction.LOGIN, name = 'Claude Code', onclose }: { action?: LoginAction; name?: string; onclose: () => void } = $props();
	const out = $derived(action === LoginAction.LOGOUT);
</script>

<Dialog
	title={out ? `Log out of ${name}` : `Log in to ${name}`}
	note="{out
		? 'Signs your account out of all your environments.'
		: 'Open the link shown below, sign in, and paste the code back here. Your login is shared by all your threads.'} The environment may take a few seconds to start."
	{onclose}
	class="h-[min(36rem,85dvh)] sm:max-w-3xl"
>
	<div class="min-h-0 flex-1 overflow-hidden rounded-lg"><Terminal kind={{ case: 'login', value: action }} /></div>
</Dialog>
