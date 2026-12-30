import { useEffect, useRef, type ComponentProps } from 'react';
import { usePathname } from 'expo-router';
import { Host as Native, Icon as NativeIcon, type MaterialColors } from '@expo/ui/jetpack-compose';
import type { ColorValue } from 'react-native';
import { drawable, type SFSymbol } from './icon';
import { color } from './theme';

/** Material's color roles in Banda's colors: without them Compose takes the wallpaper's, and yellow has a meaning here. */
const roles = (): Partial<MaterialColors> => {
	const { bg, card, muted, pressed, grouped, fg, mutedFg, border, primary, onPrimary, destructive } = color as unknown as Record<keyof typeof color, `#${string}`>;
	return {
		primary, onPrimary, primaryContainer: muted, onPrimaryContainer: fg, secondary: fg, onSecondary: bg, secondaryContainer: pressed, onSecondaryContainer: fg,
		tertiary: fg, onTertiary: bg, tertiaryContainer: pressed, onTertiaryContainer: fg, background: bg, onBackground: fg, surface: bg, onSurface: fg, surfaceVariant: muted, onSurfaceVariant: mutedFg,
		surfaceTint: fg, inverseSurface: fg, inverseOnSurface: bg, error: destructive, onError: bg, outline: mutedFg, outlineVariant: border,
		surfaceContainerLowest: card, surfaceContainerLow: card, surfaceContainer: card, surfaceContainerHigh: card, surfaceContainerHighest: muted, surfaceBright: card, surfaceDim: grouped
	};
};

/** Where Compose starts in a React Native page. */
export const Host = (props: ComponentProps<typeof Native>) => <Native colorOverrides={roles()} {...props} />;

/** On a field for a secret: what is in it is no password for Android to offer to save, as for iOS (form.tsx). */
export const unsaved = { contentType: 'one-time-code' };

/** A symbol inside Compose. */
export const Glyph = ({ name, size = 24, tint, label }: { name: SFSymbol; size?: number; tint?: ColorValue; label?: string }) => <NativeIcon source={drawable(name)} size={size} tint={tint ?? color.fg} contentDescription={label} />;

/** A menu and a sheet are windows over the page: one stays when a notification or a link opens another page, unless it closes. */
export function useLeft(close: () => void) {
	const path = usePathname();
	const from = useRef(path);
	useEffect(() => {
		if (path !== from.current) close();
	});
}
