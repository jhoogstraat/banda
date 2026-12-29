<script lang="ts">
	// Settings: the signed-in person's own forge accounts, a row per forge and host the team has set up (GitHub
	// through the team's GitHub App, GitLab through its application per host). Pull requests, comments and pushes
	// from their threads then go out as them; the tokens stay in the API. A forge the team doesn't use isn't shown.
	import { page } from '$app/state';
	import { afterNavigate, replaceState } from '$app/navigation';
	import { timestampDate } from '@bufbuild/protobuf/wkt';
	import ForgeMark from '#lib/components/forge-mark.svelte';
	import SettingsHeading from '#lib/components/settings-heading.svelte';
	import * as Avatar from '#lib/components/ui/avatar/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { accounts, connectFailure, connectNote, connectUrl, endedText, forgeName, unavailableText } from '#lib/forge.js';
	import { end, forges, loadForges } from '#lib/forges.svelte.js';
	import type { Forge } from '#lib/gen/banda/v1/banda_pb.js';
	import { userName } from '#lib/threads.svelte.js';
	import { initials, since } from '#lib/utils.js';

	// Coming back from GitHub or GitLab: the outcome of the flow, said once and dropped from the address once the router can.
	const back = page.url.searchParams;
	const kinds = ['github', 'gitlab'];
	let notice = $state(kinds.map((kind) => connectFailure(kind, back.get(kind) ?? '', back.get('login') ?? '')).join(''));
	afterNavigate(() => {
		const url = new URL(page.url.href);
		if (!kinds.some((kind) => url.searchParams.has(kind))) return;
		for (const p of [...kinds, 'login']) url.searchParams.delete(p);
		replaceState(url, page.state);
	});

	$effect(() => {
		loadForges();
	});

	let busy = $state('');
	async function disconnect(f: Forge) {
		notice = '';
		busy = f.host;
		notice = (await end('disconnect', f)) ?? '';
		busy = '';
	}
</script>

{#snippet account(f: Forge, showHost: boolean)}
	{@const name = forgeName(f.kind)}
	{@const conn = f.connection}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-3 p-4">
		<span class="relative shrink-0">
			{#if conn}
				<Avatar.Root class="size-9">
					<Avatar.Image src={conn.avatarUrl} alt="" />
					<Avatar.Fallback class="text-xs">{initials(conn.login)}</Avatar.Fallback>
				</Avatar.Root>
				<span class="absolute -right-1 -bottom-1 grid size-4.5 place-items-center rounded-full bg-background ring-2 ring-background">
					<ForgeMark kind={f.kind} class="size-3.5" />
				</span>
			{:else}
				<span class="grid size-9 place-items-center rounded-full bg-muted text-muted-foreground"><ForgeMark kind={f.kind} class="size-5" /></span>
			{/if}
		</span>
		<div class="min-w-0 flex-1 basis-48">
			<p class="truncate text-sm font-medium">
				{name}{#if showHost}<span class="font-normal text-muted-foreground"> on {f.host}</span>{/if}
			</p>
			<p class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
				{#if conn?.broken}
					<span class="size-2 shrink-0 rounded-full attention-dot"></span>
					<span class="text-attention-text">{name} no longer accepts your connection as @{conn.login}</span>
				{:else if conn}
					<span class="size-2 shrink-0 rounded-full bg-success"></span>
					<span class="truncate">
						Connected as <span class="text-foreground">@{conn.login}</span>
						<span title={conn.connectedAt && timestampDate(conn.connectedAt).toLocaleString()}>· {since(conn.connectedAt)}</span>
					</span>
				{:else}
					<span class="size-2 shrink-0 rounded-full border border-muted-foreground"></span>
					<span>Not connected{connectNote(f.kind) && `. ${connectNote(f.kind)}`}</span>
				{/if}
			</p>
		</div>
		<div class="ml-auto flex gap-1">
			{#if !conn || conn.broken}
				<Button size="sm" href={connectUrl(f)} data-sveltekit-reload><ForgeMark kind={f.kind} class="size-3.5" /> {conn ? 'Reconnect' : 'Connect'} {name}</Button>
			{/if}
			{#if conn}
				<Button size="sm" variant={conn.broken ? 'ghost' : 'outline'} disabled={busy === f.host} onclick={() => disconnect(f)} aria-label="Disconnect {name} on {f.host}">
					{busy === f.host ? 'Disconnecting…' : 'Disconnect'}
				</Button>
			{/if}
		</div>
	</div>
{/snippet}

<section id="accounts" aria-label="Accounts">
	<SettingsHeading title="Accounts" note="connect once, so your threads open pull requests and push as you" error={forges.error} />
	{#if notice}<p class="mb-3 text-sm text-warning-foreground" role="status">{notice}</p>{/if}
	<div class="divide-y rounded-lg border">
		{#if !forges.res}
			{#if !forges.error}<p class="p-4 text-sm text-muted-foreground">Loading…</p>{/if}
		{:else}
			{#each accounts(forges.res.forges) as { kind, ready, broken, ended, legacy } (kind)}
				<section id={kind} aria-label={forgeName(kind)} class="divide-y scroll-mt-4">
					{#each ready as f (f.host)}
						{@render account(f, ready.length > 1 || f.host !== `${kind}.com`)}
						{#if f.app?.needsAttention}
							<p class="px-4 py-3 text-xs text-warning-foreground">
								The team’s {kind === 'gitlab' ? 'GitLab application' : 'GitHub App'} for {f.host} needs attention: {forgeName(kind)} refused its ID or
								secret, so Banda can’t renew connections there. Your tokens are kept;
								<a href="#{kind}-app" class="underline underline-offset-2">see the {kind === 'gitlab' ? 'application' : 'app'}</a>.
							</p>
						{/if}
					{:else}
						{#if broken || kind === 'github'}
							<div class="flex flex-wrap items-center gap-x-3 gap-y-3 p-4 text-sm">
								<span class="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><ForgeMark {kind} class="size-5" /></span>
								<div class="min-w-0 flex-1 basis-48">
									<p class="font-medium">{forgeName(kind)}</p>
									<p class="text-xs {broken ? 'text-attention-text' : 'text-muted-foreground'}">{unavailableText(kind, broken)}</p>
								</div>
								<Button size="sm" variant="outline" class="ml-auto" href="#{kind}-app">{broken ? 'See what’s wrong' : 'Set it up'}</Button>
							</div>
						{/if}
					{/each}
					{#each ended as f (f.host)}
						{@const { by, at } = f.lastChange!}
						<p class="px-4 py-3 text-xs text-muted-foreground" title={at && timestampDate(at).toLocaleString()}>
							<span class="font-medium text-foreground">{userName(by)}</span>
							{endedText(f)}
						</p>
					{/each}
					{#if legacy}
						<p class="px-4 py-3 text-xs text-muted-foreground">
							{#each legacy.split(/(GIT(?:LAB)?_TOKEN)/) as part, i (i)}{#if i % 2}<a href="#secrets" class="font-mono underline underline-offset-2">{part}</a>{:else}{part}{/if}{/each}
						</p>
					{/if}
				</section>
			{/each}
		{/if}
	</div>
</section>
