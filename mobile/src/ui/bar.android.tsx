import { useState, type ComponentProps } from 'react';
import { Stack } from 'expo-router';
import { Box, Button, IconButton, Text, TextButton } from '@expo/ui/jetpack-compose';
import { padding } from '@expo/ui/jetpack-compose/modifiers';
import type { SFSymbol } from './icon';
import { Popup, type MenuItem } from './menu';
import { Glyph } from './native';
import { color } from './theme';

export type BarAction = { title: string; disabled?: boolean; busy?: boolean; /** `main`: what the page is for. `plain`: Cancel. */ look?: 'main' | 'done' | 'plain'; run: () => void };

/** A button with words in the header. A function, as on iOS. */
export const barAction = (action: BarAction) => <HeaderButton {...action} />;

function HeaderButton({ title, disabled, busy, look, run }: BarAction) {
	'use no memo'; // colors: the header's host has Material's own
	const Kind = look === 'plain' ? TextButton : Button;
	const colors = look === 'plain' ? { contentColor: color.fg } : { containerColor: color.primary, contentColor: color.onPrimary, disabledContainerColor: color.pressed, disabledContentColor: color.mutedFg };
	return (
		<Kind enabled={!disabled && !busy} onClick={run} colors={colors} contentPadding={{ start: 16, end: 16 }} modifiers={[padding(8, 0, 8, 0)]}>
			<Text style={{ fontWeight: '600' }}>{busy ? `${title}…` : title}</Text>
		</Kind>
	);
}

export type BarMenu = { icon: SFSymbol; label: string; title?: string; groups: MenuItem[][] };

/** An icon in the header that opens a menu. Not the router's own, which marks what is picked in the wallpaper's colors. */
export const barMenu = (menu: BarMenu) => <HeaderMenu {...menu} />;

function HeaderMenu({ icon, label, groups }: BarMenu) {
	const [open, setOpen] = useState(false);
	return (
		<Box>
			<IconButton onClick={() => setOpen(true)}><Glyph name={icon} label={label} /></IconButton>
			<Popup groups={groups} open={open} onClose={() => setOpen(false)} />
		</Box>
	);
}

/** The buttons at one end of the header, their menus in Banda's colors. */
export const Bar = (props: ComponentProps<typeof Stack.Toolbar>) => <Stack.Toolbar tintColor={color.fg} backgroundColor={color.card} buttonContainerColor="transparent" {...props} />;
