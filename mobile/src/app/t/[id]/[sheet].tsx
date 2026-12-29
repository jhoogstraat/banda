import { CommentSheet } from '@/features/diff';
import { PullCreateSheet } from '@/features/pull';
import { ForkSheet, HandoffSheet, RepoSheet, RunSheet, SnoozeSheet, SpawnSheet } from '@/features/run';
import { named } from '@/ui/named';

export { ErrorBoundary } from '@/ui/page-error';

export default named('sheet', { run: RunSheet, fork: ForkSheet, spawn: SpawnSheet, handoff: HandoffSheet, repo: RepoSheet, snooze: SnoozeSheet, comment: CommentSheet, 'pull-create': PullCreateSheet });
