import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Box, DropdownMenuGroup, DropdownMenuItem, DropdownMenuPopup, Spacer, Text } from '@expo/ui/jetpack-compose';
import { height, verticalScroll } from '@expo/ui/jetpack-compose/modifiers';
import { choices } from '@web/options.ts';
import { Chip } from './chip';
import { haptic } from './haptics';
import type { SFSymbol } from './icon';
import { Glyph, Host, useLeft } from './native';
import { Tap } from './tap';
import { color } from './theme';

type Option = readonly [value: string, label: string];
export type Choice = { label: string; value: string; options: readonly (string | Option)[]; onPick: (value: string) => void };
/** An entry of a menu. `on`: it is switched on or off, and has a tick while it is on. */
export type MenuItem = { id?: string; title: string; icon?: SFSymbol; destructive?: boolean; disabled?: boolean; on?: boolean; run: () => void };

/** The entries as a Material menu at the place of the Compose element it is in. */
export function Popup(props: { groups: MenuItem[][]; open: boolean; onClose: () => void }) {
	return props.open && <Open {...props} />;
}

function Open({ groups, open, onClose }: { groups: MenuItem[][]; open: boolean; onClose: () => void }) {
	useLeft(onClose);
	const shown = groups.filter((g) => g.length);
	return (
		<DropdownMenuPopup expanded={open} onDismissRequest={onClose} modifiers={[verticalScroll()]}>
			{shown.map((group, i) => (
				<Box key={i}>
					{i > 0 && <Spacer modifiers={[height(2)]} />}
					<DropdownMenuGroup shapes={{ index: i, count: shown.length }} containerColor={color.raised}>
						{group.map((a, n) => {
							const ink = a.destructive ? color.destructive : color.fg;
							return (
								<DropdownMenuItem
									key={a.id ?? a.title}
									enabled={!a.disabled}
									shape={{ index: n, count: group.length }}
									elementColors={{ textColor: ink, leadingIconColor: ink, trailingIconColor: ink }}
									onClick={() => {
										onClose();
										a.run();
									}}
								>
									{a.icon && <DropdownMenuItem.LeadingIcon><Glyph name={a.icon} size={20} tint={ink} /></DropdownMenuItem.LeadingIcon>}
									<DropdownMenuItem.Text><Text>{a.title}</Text></DropdownMenuItem.Text>
									{a.on && <DropdownMenuItem.TrailingIcon><Glyph name="checkmark" size={20} label="On" /></DropdownMenuItem.TrailingIcon>}
								</DropdownMenuItem>
							);
						})}
					</DropdownMenuGroup>
				</Box>
			))}
		</DropdownMenuPopup>
	);
}

/** Material's menu, opened by a tap on what it is around. `label`: what TalkBack says of that, `hint`: what the tap does. */
export function Menu({ groups, label, hint, disabled, children }: { groups: MenuItem[][]; label: string; hint?: string; disabled?: boolean; children: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<View collapsable={false}>
			<Tap label={label} hint={hint} open={open} disabled={disabled} onPress={() => (haptic.tap(), setOpen(true))}>
				{children}
			</Tap>
			{/* Only while it is open: a page may have many. */}
			{open && (
				<Host style={styles.anchor} pointerEvents="none">
					<Box>
						<Popup groups={groups} open onClose={() => setOpen(false)} />
					</Box>
				</Host>
			)}
		</View>
	);
}

export const pickItems = ({ value, options, onPick }: Choice): MenuItem[] =>
	choices(options, value).map(([v, title]) => ({ id: v, title, on: v === value, run: () => v !== value && (haptic.pick(), onPick(v)) }));

/** A chip with its choices in a menu; the name alone while nothing is picked, or to add one of them. `on`: it narrows something, so it is filled. */
export function ChoiceMenu({ icon, on, short = (text) => text, ...choice }: Choice & { icon?: SFSymbol; on?: boolean; short?: (text: string) => string }) {
	const { label, value, options } = choice;
	const now = choices(options, value).find(([v]) => v === value)?.[1];
	return (
		<Menu groups={[pickItems(choice)]} label={now === undefined ? label : `${label}: ${now}`}>
			<Chip icon={icon} label={now === undefined ? label : short(now)} selected={on} trailing="chevron.up.chevron.down" />
		</Menu>
	);
}

const styles = StyleSheet.create({ anchor: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 1 } });
