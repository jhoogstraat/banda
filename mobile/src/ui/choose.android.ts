import { open } from './dialogs';
import { haptic } from './haptics';
import type { SFSymbol } from './icon';
import type { MenuItem } from './menu';

export type Choice = { title: string; icon?: SFSymbol; destructive?: boolean; run: () => void };

/** One of a few things to do, in a sheet from below. */
export const choose = (choices: Choice[], title?: string) => chooseFrom([choices], title);

/** The same in groups: what a long press opens. */
export function chooseFrom(groups: MenuItem[][], title?: string) {
	haptic.tap();
	open({ is: 'choose', title, groups });
}
