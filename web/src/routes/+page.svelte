<script lang="ts">
	import ForgeAction from '#lib/components/forge-action.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { ConnectError } from '@connectrpc/connect';
	import BrainIcon from '@lucide/svelte/icons/brain';
	import ContactRoundIcon from '@lucide/svelte/icons/contact-round';
	import CpuIcon from '@lucide/svelte/icons/cpu';
	import PlugIcon from '@lucide/svelte/icons/plug';
	import SlidersHorizontalIcon from '@lucide/svelte/icons/sliders-horizontal';
	import SplitIcon from '@lucide/svelte/icons/split';
	import Chip from '#lib/chat/chip.svelte';
	import { draftOf } from '#lib/chat/draft.svelte.js';
	import MessageBox from '#lib/chat/message-box.svelte';
	import LoginDialog from '#lib/components/login-dialog.svelte';
	import OptionMenu from '#lib/components/option-menu.svelte';
	import { efforts, models, raceTries, tryOptions } from '#lib/options.js';
	import PageHeader from '#lib/components/page-header.svelte';
	import RepoPicker from '#lib/components/repo-picker.svelte';
	import Button from '#lib/ui/button.svelte';
	import Popover from '#lib/ui/popover.svelte';
	import { api, settingsApi } from '#lib/api.js';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import type { Attachment } from '#lib/gen/banda/v1/banda_pb.js';
	import { permissionModes } from '#lib/permissions.js';
	import { profileLabel, profileOptions } from '#lib/profiles.js';
	import { connectHint, defaultsOf, type Defaults } from '#lib/settings.js';
	import { projects, threads } from '#lib/threads.svelte.js';
	import { branchOf, noRepo } from '#lib/projects.js';

	// A new thread is an empty chat: the first message creates it. The last repository is remembered
	// (the app is a client-only SPA, so localStorage is always there).
	let repoUrl = $state(threads.project || localStorage.getItem('banda.repoUrl') || '');
	// Typed for this repository, else what its last thread started from.
	const typedBranches: Record<string, string> = $state({});
	const baseBranch = $derived(typedBranches[repoUrl] ?? branchOf([...threads.list, ...threads.mentioned], repoUrl));
	// Not remembered: it starts at the defaults from Settings (Banda's until loaded), and every try runs (and bills) its own agent.
	let defaults = $state.raw(defaultsOf());
	const picked = $state<Partial<Defaults>>({});
	const chosen = $derived({ ...defaults, ...picked });
	let tries = $state(tryOptions[0]);
	// The Options chip names only what differs from these.
	const changed = $derived(
		[
			chosen.model !== defaults.model && chosen.model,
			chosen.effort !== defaults.effort && chosen.effort,
			chosen.profile !== defaults.profile && profileLabel(chosen.profile),
			chosen.permissions !== defaults.permissions && chosen.permissions,
			tries !== tryOptions[0] && tries
		]
			.filter(Boolean)
			.join(', ')
	);
	// Without a remembered choice, default to the most recently active repository once the sidebar has loaded.
	$effect(() => {
		if (!repoUrl) repoUrl = projects()[0] ?? '';
	});
	// The new-thread dialog links here with ?repo=<url>.
	$effect(() => {
		const repo = page.url.searchParams.get('repo');
		if (repo) repoUrl = repo;
	});
	let connect = $state<ReturnType<typeof connectHint>>('');
	let loginOpen = $state(false);
	const checkAccount = () =>
		settingsApi.getSettings({}).then(
			({ accounts, threadDefaults }) => ([connect, defaults] = [connectHint(accounts), defaultsOf(threadDefaults)]),
			(e) => (error = `Couldn't load your defaults, so these are Banda's: ${ConnectError.from(e).rawMessage}`)
		);
	let busy = $state(false);
	let error = $state('');
	checkAccount();

	async function start(prompt: string, attachments: Attachment[]) {
		if (!repoUrl) throw new Error('Choose a repository first.');
		localStorage.setItem('banda.repoUrl', repoUrl);
		const { threads } = await api.createThreads({
			repoUrl: repoUrl === noRepo ? '' : repoUrl,
			baseBranch,
			prompt,
			tries: raceTries(tries, chosen.model, chosen.effort),
			permissionMode: permissionModes[chosen.permissions],
			profile: chosen.profile,
			attachments
		});
		await goto(threads.length > 1 ? `/compare?race=${threads[0].raceId}` : `/t/${threads[0].id}`);
	}
</script>

<div class="flex min-w-0 flex-1 flex-col">
	<PageHeader><h1 class="text-sm font-medium">New thread</h1></PageHeader>

	<!-- The question sits on the box that answers it: centered on a desktop, at the thumb on a phone. -->
	<div class="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col justify-end overflow-y-auto px-4 pb-4 md:justify-center md:pb-[12dvh]">
		<div class="mb-6 space-y-1 text-center">
			<h2 class="font-heading text-2xl font-semibold tracking-tight highlighter:font-bold logbook:text-3xl logbook:font-medium common-room:text-3xl common-room:font-bold">What should the agent work on?</h2>
			<p class="text-sm text-pretty text-muted-foreground">
				It works in its own sandbox, {repoUrl === noRepo ? 'in an empty folder' : 'on its own branch'}. Teammates can follow along and join in.
			</p>
		</div>
		{#if connect}
			<div class="mb-2 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3 text-sm">
				<PlugIcon class="size-4 shrink-0 text-muted-foreground" />
				<span class="flex-1">Connect Claude Code to start a thread.</span>
				{#if connect === 'key'}
					<Button size="sm" href="/settings">Add an API key</Button>
				{:else}
					<Button size="sm" variant="ghost" href="/settings">Settings</Button>
					<Button size="sm" onclick={() => (loginOpen = true)}>Connect</Button>
				{/if}
			</div>
		{/if}
		{#if error}
			<div class="mb-2 flex flex-wrap items-center gap-2">
				<p class="text-sm text-destructive">{error}</p>
				<ForgeAction message={error} />
			</div>
		{/if}
		<MessageBox draft={draftOf('new')} send={start} bind:error bind:busy disabled={busy} wants="text" placeholder="Describe the task. Enter sends, Shift+Enter adds a line.">
			{#snippet chips()}
				<RepoPicker bind:repoUrl bind:baseBranch={() => baseBranch, (branch) => (typedBranches[repoUrl] = branch)} />
				<Popover class="flex-col items-start gap-1 p-1.5 open:flex">
					{#snippet button(opener)}
						<Chip {...opener} class="min-w-0" aria-label={changed ? `Options: ${changed}` : 'Options'}>
							<SlidersHorizontalIcon />
							<span class="max-w-56 truncate">Options{changed ? ` · ${changed}` : ''}</span>
						</Chip>
					{/snippet}
					<OptionMenu label="Model" icon={CpuIcon} bind:value={() => chosen.model, (model) => (picked.model = model)} options={models} />
					<OptionMenu label="Effort" icon={BrainIcon} bind:value={() => chosen.effort, (effort) => (picked.effort = effort)} options={efforts} />
					<OptionMenu label="Profile" icon={ContactRoundIcon} bind:value={() => chosen.profile, (profile) => (picked.profile = profile)} options={profileOptions} />
					<OptionMenu label="Permissions" icon={ShieldIcon} bind:value={() => chosen.permissions, (permissions) => (picked.permissions = permissions)} options={Object.keys(permissionModes)} />
					<OptionMenu label="Try N ways" icon={SplitIcon} bind:value={tries} options={tryOptions} />
				</Popover>
			{/snippet}
		</MessageBox>
	</div>
</div>

{#if loginOpen}<LoginDialog onclose={() => ((loginOpen = false), checkAccount())} />{/if}
