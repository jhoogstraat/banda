<script lang="ts">
	import { page } from '$app/state';
	import { Code, ConnectError } from '@connectrpc/connect';
	import Button from '#lib/ui/button.svelte';
	import { userApi } from '#lib/api.js';

	// The Banda app on a phone opens this page to sign in (docs/mobile.md, "Sign-in"). Anyone can make a link to it,
	// so nothing happens before Continue, and the page says where the sign-in goes. Without a session its first call
	// goes through /signin and back here.
	const q = page.url.searchParams;
	const [challenge, redirect] = [q.get('challenge') ?? '', q.get('redirect') ?? ''];
	const device = (q.get('device') ?? '').trim().slice(0, 40) || 'your phone';

	let name = $state('');
	let error = $state('');
	let step = $state<'ask' | 'refused' | 'sent' | 'cancelled'>(challenge && redirect ? 'ask' : 'refused');
	// The provider's sign-in may have ended meanwhile: then the page is on its way to /signin.
	const failed = (e: unknown) => {
		const err = ConnectError.from(e);
		if (err.code !== Code.Unauthenticated) error = err.rawMessage;
		return err.code;
	};
	userApi.me({}).then((r) => (name = r.user?.name ?? ''), failed);

	async function signIn() {
		error = '';
		try {
			const { url } = await userApi.appAuthorize({ challenge, redirect, device: q.get('device') ?? '' });
			step = 'sent';
			location.href = url;
		} catch (e) {
			if ([Code.InvalidArgument, Code.PermissionDenied].includes(failed(e))) step = 'refused';
		}
	}
</script>

<svelte:head>
	<title>Sign in to the app · Banda</title>
</svelte:head>

<main class="grid min-h-dvh place-items-center bg-background p-6">
	<div class="flex w-full max-w-sm flex-col gap-6">
		<h1 class="text-3xl font-semibold tracking-tight">Banda</h1>
		{#if step === 'refused'}
			<div class="flex flex-col gap-3 text-sm">
				<p role="alert" class="text-destructive">{error || 'This link is incomplete, so nothing was signed in.'}</p>
				{#if redirect}<p>It asked for <span class="font-mono break-all">{redirect}</span>.</p>{/if}
				<p class="text-muted-foreground">
					If someone sent you this link, close the page: nobody got in. If you came from the app, start its sign-in again. Expo Go on
					Android works with the published app and on a private network; for any other address, whoever runs Banda first adds it to
					<span class="font-mono">APP_REDIRECTS</span>.
				</p>
			</div>
		{:else if step === 'sent'}
			<p role="status" class="text-sm">Confirmed. The app opens by itself and signs in; if it doesn’t, close this page and start again from the app.</p>
		{:else if step === 'cancelled'}
			<p role="status" class="text-sm">Nothing was signed in. You can close this page.</p>
		{:else}
			<div class="flex flex-col gap-2">
				<h2 class="text-base">
					Sign in to the Banda app on <strong class="break-words">{device}</strong> as <strong>{name || '…'}</strong>?
				</h2>
				<p class="text-sm text-muted-foreground">
					Continue only if you just started this in the app: it can then do everything you can, for 30 days or until you sign it out in Settings.
				</p>
				<p class="text-xs text-muted-foreground">Opens <span class="font-mono break-all">{redirect}</span></p>
			</div>
			{#if error}<p role="alert" class="text-sm text-destructive">{error}</p>{/if}
			<div class="flex flex-col gap-2">
				<Button size="lg" class="w-full" disabled={!name} onclick={signIn}>Continue</Button>
				<Button size="lg" variant="outline" class="w-full" onclick={() => (step = 'cancelled')}>Cancel</Button>
			</div>
		{/if}
	</div>
</main>
