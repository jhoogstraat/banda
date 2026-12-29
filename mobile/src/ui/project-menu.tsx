import { Stack } from 'expo-router';
import { prefs } from '@/state/prefs';
import { projectName } from '@web/projects.ts';

/** The header's project filter, shared by the lists. A function, as the native header reads its items and ignores components. */
export const projectMenu = (project: string, projects: string[]) => (
	<Stack.Toolbar.Menu icon={project ? 'line.3.horizontal.decrease.circle.fill' : 'line.3.horizontal.decrease'} accessibilityLabel={project ? `Project: ${projectName(project)}` : 'Filter by project'}>
		{['', ...projects].map((p) => (
			<Stack.Toolbar.MenuAction key={p} isOn={project === p} onPress={() => prefs.set({ project: p })}>
				{p ? projectName(p) : 'All projects'}
			</Stack.Toolbar.MenuAction>
		))}
	</Stack.Toolbar.Menu>
);
