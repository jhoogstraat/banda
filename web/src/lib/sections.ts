// The sections of Settings: one page on the web, in this order, and a page each in the mobile app.
type Section = { group: 'You' | 'Team' | 'Here'; title: string; note: string };
const all = {
	claude: { group: 'You', title: 'Claude Code', note: 'Applies to environments started afterwards.' },
	accounts: { group: 'You', title: 'Accounts', note: 'Connect once, so your threads open pull requests and push as you.' },
	git: { group: 'You', title: 'Git identity', note: 'Who your commits are by. Applies to environments started afterwards.' },
	defaults: { group: 'You', title: 'New threads', note: 'What the new-thread page starts with; change them per thread there.' },
	secrets: { group: 'You', title: 'Secrets', note: 'Passed to all your threads as environment variables.' },
	phones: { group: 'You', title: 'Phones', note: 'Where you are signed in with the Banda app.' },
	'github-app': { group: 'Team', title: 'GitHub App', note: 'Lets threads push and open pull requests with hour-long tokens for their own repository.' },
	'gitlab-app': { group: 'Team', title: 'GitLab', note: 'Lets threads push and open merge requests with two-hour, git-only tokens. One application per host.' },
	'team-secrets': { group: 'Team', title: 'Team secrets', note: 'In every teammate’s threads; a personal secret of the same name wins.' },
	'workload-identity': { group: 'Team', title: 'Workload identity', note: 'Short-lived tokens naming each thread’s owner, for secret managers and clouds to trust.' },
	notifications: { group: 'Here', title: 'Notifications', note: 'Never for the page on screen.' },
	appearance: { group: 'Here', title: 'Appearance', note: '' }
} satisfies Record<string, Section>;
export type SectionId = keyof typeof all;
export const sections: Record<SectionId, Section> = all;
export const sectionsOf = (group: Section['group']) => (Object.keys(sections) as SectionId[]).filter((id) => sections[id].group === group);
export const teamNote = 'Shared by everyone: a change here applies to every teammate.';
