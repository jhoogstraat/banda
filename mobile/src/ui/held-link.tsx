import type { ReactElement } from 'react';
import { Link, type Href } from 'expo-router';
import type { MenuItem } from './menu';

/** A row that opens a page, and a menu when it is held. The child takes the press: a Pressable. */
export const HeldLink = ({ href, groups, children }: { href: Href; /** Over Android's sheet, which doesn't show the row. */ title: string; groups: MenuItem[][]; children: ReactElement }) => (
	<Link href={href} asChild>
		{groups.length ? <Link.Trigger>{children}</Link.Trigger> : children}
		{groups.length > 0 && (
			<Link.Menu>
				{groups.map((g, i) => (
					<Link.Menu key={i} inline>
						{g.map((a) => (
							<Link.MenuAction key={a.id ?? a.title} title={a.title} icon={a.icon} destructive={a.destructive} disabled={a.disabled} onPress={a.run} />
						))}
					</Link.Menu>
				))}
			</Link.Menu>
		)}
	</Link>
);
