import { cloneElement, type ReactElement } from 'react';
import type { PressableProps } from 'react-native';
import { router, type Href } from 'expo-router';
import { chooseFrom } from './choose';
import type { MenuItem } from './menu';

/** A row that opens a page, and a sheet of what to do with it when it is held. The child takes the press: a Pressable. */
export const HeldLink = ({ href, title, groups, children }: { href: Href; title: string; groups: MenuItem[][]; children: ReactElement }) =>
	cloneElement(children as ReactElement<PressableProps>, { onPress: () => router.push(href), onLongPress: groups.length ? () => chooseFrom(groups, title) : undefined });
