// How pull requests look on the web. Colours follow the forges' own (open green, draft grey, merged violet, closed red);
// checks and reviews add a glyph only when they say something.
import type { Component } from 'svelte';
import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
import CircleDashedIcon from '@lucide/svelte/icons/circle-dashed';
import CircleDotIcon from '@lucide/svelte/icons/circle-dot';
import CircleXIcon from '@lucide/svelte/icons/circle-x';
import GitMergeIcon from '@lucide/svelte/icons/git-merge';
import GitPullRequestIcon from '@lucide/svelte/icons/git-pull-request';
import GitPullRequestClosedIcon from '@lucide/svelte/icons/git-pull-request-closed';
import GitPullRequestDraftIcon from '@lucide/svelte/icons/git-pull-request-draft';
import { ChecksState, PullState } from './gen/banda/v1/banda_pb.js';
import { checkLabels, pullLabels } from './pullrequests';

type Look = { label: string; icon: Component; class: string };

export const pullStates: Record<PullState, Look> = {
	[PullState.UNSPECIFIED]: { label: pullLabels[PullState.UNSPECIFIED], icon: GitPullRequestIcon, class: 'text-success-foreground' },
	[PullState.OPEN]: { label: pullLabels[PullState.OPEN], icon: GitPullRequestIcon, class: 'text-success-foreground' },
	[PullState.DRAFT]: { label: pullLabels[PullState.DRAFT], icon: GitPullRequestDraftIcon, class: 'text-zinc-500 dark:text-zinc-400' },
	[PullState.MERGED]: { label: pullLabels[PullState.MERGED], icon: GitMergeIcon, class: 'text-violet-600 dark:text-violet-400' },
	[PullState.CLOSED]: { label: pullLabels[PullState.CLOSED], icon: GitPullRequestClosedIcon, class: 'text-destructive' }
};

export const checkStates: Record<ChecksState, Look> = {
	[ChecksState.UNSPECIFIED]: { label: checkLabels[ChecksState.UNSPECIFIED], icon: CircleDashedIcon, class: 'text-muted-foreground' },
	[ChecksState.PENDING]: { label: checkLabels[ChecksState.PENDING], icon: CircleDotIcon, class: 'text-warning-foreground' },
	[ChecksState.PASSING]: { label: checkLabels[ChecksState.PASSING], icon: CircleCheckIcon, class: 'text-success-foreground' },
	[ChecksState.FAILING]: { label: checkLabels[ChecksState.FAILING], icon: CircleXIcon, class: 'text-destructive' },
	[ChecksState.SKIPPED]: { label: checkLabels[ChecksState.SKIPPED], icon: CircleDashedIcon, class: 'text-muted-foreground' }
};
