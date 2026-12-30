import type { ComponentProps } from 'react';
import { Stack } from 'expo-router';
import { barIcon, type SFSymbol } from './icon';
import type { MenuItem } from './menu';
import { color } from './theme';

export type BarAction = { title: string; disabled?: boolean; busy?: boolean; /** `main`: what the page is for. `plain`: Cancel. */ look?: 'main' | 'done' | 'plain'; run: () => void };

/** A button with words in the native header. A function, as the header reads its items and ignores components. */
export function barAction({ title, disabled, busy, look = 'done', run }: BarAction) {
	const off = disabled || busy;
	return look === 'main' ? (
		// A filled button that is off is gray on gray.
		<Stack.Toolbar.Button variant={off ? 'plain' : 'prominent'} tintColor={color.fg} disabled={off} onPress={run}>
			{title}
		</Stack.Toolbar.Button>
	) : (
		<Stack.Toolbar.Button variant={look} disabled={off} onPress={run}>
			{title}
		</Stack.Toolbar.Button>
	);
}

export type BarMenu = { icon: SFSymbol; label: string; /** iOS writes it over the entries. */ title?: string; groups: MenuItem[][] };
const actions = (items: MenuItem[]) =>
	items.map((a) => (
		<Stack.Toolbar.MenuAction key={a.id ?? a.title} icon={a.icon && barIcon(a.icon)} isOn={a.on} destructive={a.destructive} disabled={a.disabled} onPress={a.run}>
			{a.title}
		</Stack.Toolbar.MenuAction>
	));

/** An icon in the header that opens a menu. A function, too. */
export const barMenu = ({ icon, label, title, groups }: BarMenu) => (
	<Stack.Toolbar.Menu icon={barIcon(icon)} accessibilityLabel={label} title={title}>
		{groups.length === 1
			? actions(groups[0])
			: groups.map((items, i) => (
					<Stack.Toolbar.Menu key={i} inline>
						{actions(items)}
					</Stack.Toolbar.Menu>
				))}
	</Stack.Toolbar.Menu>
);

/** The buttons at one end of the header. */
export const Bar = (props: ComponentProps<typeof Stack.Toolbar>) => <Stack.Toolbar {...props} />;
