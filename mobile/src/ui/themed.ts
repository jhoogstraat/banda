import type { ReactNode } from 'react';
import { DynamicColorIOS, StyleSheet, type ColorValue } from 'react-native';

type Styles = Parameters<typeof StyleSheet.create>[0];

/** A color that follows light and dark by itself. */
export const pair = (light: string, dark: string): ColorValue => DynamicColorIOS({ light, dark });

/** Something made of colors. On Android they don't follow light and dark, so there it is made once for each (themed.android.ts). */
export const themed = <T extends object>(make: () => T): T => make();

/** The styles of a component that has colors; one without uses StyleSheet.create. */
export const sheet = <const T extends Styles>(make: () => T): T => StyleSheet.create(make()) as T;

/** Around every page of a stack: builds it anew when light and dark change, where its colors don't change by themselves. */
export const freshPage = ({ children }: { children: ReactNode; route: object }) => children as React.JSX.Element;
