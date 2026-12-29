<script lang="ts">
	// Settings: the phones I'm signed in on with the Banda app (docs/mobile.md), each to sign out.
	import { timestampDate } from '@bufbuild/protobuf/wkt';
	import { ConnectError } from '@connectrpc/connect';
	import { confirmAction } from '#lib/components/confirm-dialog.svelte';
	import SettingsHeading from '#lib/components/settings-heading.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { userApi } from '#lib/api.js';
	import type { AppSession } from '#lib/gen/banda/v1/banda_pb.js';
	import { since } from '#lib/utils.js';

	let sessions = $state<AppSession[]>();
	let error = $state('');

	async function load() {
		try {
			({ sessions } = await userApi.listAppSessions({}));
			error = '';
		} catch (e) {
			error = ConnectError.from(e).rawMessage;
		}
	}
	$effect(() => {
		load();
	});

	async function signOut(s: AppSession) {
		const ask = { title: `Sign out ${s.device}?`, body: 'Banda closes in the app there, and its notifications stop. You can sign in again from the app.', action: 'Sign out' };
		if (!(await confirmAction(ask))) return;
		try {
			await userApi.revokeAppSession({ id: s.id });
		} catch (e) {
			error = ConnectError.from(e).rawMessage;
			return;
		}
		await load();
	}
</script>

<section id="phones" aria-label="Phones">
	<SettingsHeading title="Phones" note="where you are signed in with the Banda app" {error} />
	<div class="divide-y rounded-lg border">
		{#each sessions ?? [] as s (s.id)}
			<div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
				<span class="min-w-0 truncate text-sm font-medium">{s.device}</span>
				<span class="text-xs text-muted-foreground" title={s.created && timestampDate(s.created).toLocaleString()}>
					signed in {since(s.created)} · until {s.expires && timestampDate(s.expires).toLocaleDateString()}
				</span>
				<Button size="sm" variant="ghost" class="ml-auto text-destructive" aria-label="Sign out {s.device}" onclick={() => signOut(s)}>Sign out</Button>
			</div>
		{:else}
			<p class="px-4 py-3 text-sm text-muted-foreground">
				{#if sessions}
					None. <a class="underline underline-offset-2" href="https://github.com/jhoogstraat/banda/blob/main/docs/mobile.md" target="_blank" rel="noreferrer">How to get the app</a>
				{:else}
					{error ? 'Unknown.' : 'Loading…'}
				{/if}
			</p>
		{/each}
	</div>
</section>
