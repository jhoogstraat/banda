import type { ComponentType } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { NotFound } from './not-found';

/** A route that shows the screen its last part names. */
export const named = (param: string, screens: Record<string, ComponentType>) =>
	function Named() {
		const Screen = screens[useLocalSearchParams()[param] as string] ?? NotFound;
		return <Screen />;
	};
