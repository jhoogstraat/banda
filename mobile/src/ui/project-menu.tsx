import { prefs } from '@/state/prefs';
import { projectName } from '@web/projects.ts';
import { barMenu } from './bar';

/** The header's project filter, shared by the lists. A function, as the native header reads its items and ignores components. */
export const projectMenu = (project: string, projects: string[]) =>
	barMenu({
		icon: project ? 'line.3.horizontal.decrease.circle.fill' : 'line.3.horizontal.decrease',
		label: project ? `Project: ${projectName(project)}` : 'Filter by project',
		groups: [['', ...projects].map((p) => ({ id: p, title: p ? projectName(p) : 'All projects', on: project === p, run: () => prefs.set({ project: p }) }))]
	});
