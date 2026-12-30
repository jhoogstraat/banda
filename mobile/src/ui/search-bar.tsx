import { useEffect, useRef } from 'react';
import { Stack } from 'expo-router';
import type { SearchBarCommands } from 'react-native-screens';

type SearchProps = {
	placeholder: string;
	/** What it starts with. */
	start?: string;
	focus?: boolean;
	/** The page is for searching: it is always in view. Else it belongs to a list, which goes on without it. */
	pinned?: boolean;
	/** No sentences: names, paths, URLs. */
	plain?: boolean;
	onChange: (text: string) => void;
	onSubmit?: () => void;
};

/** The header's search field. */
export function SearchBar({ placeholder, start, focus, pinned, plain, onChange, onSubmit }: SearchProps) {
	const bar = useRef<SearchBarCommands>(null);
	// The native field starts empty.
	useEffect(() => {
		if (!start) return;
		const timer = setTimeout(() => bar.current?.setText(start), 300); // the header renders after the page
		return () => clearTimeout(timer);
	}, [start]);
	return (
		<Stack.SearchBar
			ref={bar}
			placeholder={placeholder}
			autoFocus={focus}
			autoCapitalize={plain ? 'none' : undefined}
			hideWhenScrolling={!pinned}
			onChangeText={(e) => onChange(e.nativeEvent.text)}
			onCancelButtonPress={() => onChange('')}
			onSearchButtonPress={onSubmit}
		/>
	);
}
