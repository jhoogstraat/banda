import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, TextInput, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { IconButton } from './button';
import { Icon } from './icon';
import { caret, color, radius, sheet, space, touch, type } from './theme';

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

/** Material's search bar, in the header in the title's place. Over a list, back ends the search before it leaves the page. */
export function SearchBar({ start = '', pinned, onChange, ...props }: SearchProps) {
	const [round, setRound] = useState(0);
	const [searching, setSearching] = useState(!!start);
	const write = (text: string) => (setSearching(!!text), onChange(text));
	useFocusEffect(
		useCallback(() => {
			if (pinned || !searching) return;
			const back = BackHandler.addEventListener('hardwareBackPress', () => {
				setSearching(false);
				setRound((n) => n + 1);
				onChange('');
				return true;
			});
			return () => back.remove();
		}, [pinned, searching, onChange])
	);
	return <Stack.Screen options={{ headerTitle: () => <SearchField key={round} {...props} start={round ? '' : start} onChange={write} /> }} />;
}

/** It keeps its own text: the header renders after the page, too late for a cursor. */
function SearchField({ placeholder, start, focus, plain, onChange, onSubmit }: SearchProps) {
	const [text, setText] = useState(start ?? '');
	const input = useRef<ComponentRef<typeof TextInput>>(null);
	// `autoFocus` comes before the header is on the screen, and does nothing.
	useEffect(() => {
		const timer = focus && setTimeout(() => input.current?.focus(), 200);
		return () => clearTimeout(timer || undefined);
	}, [focus]);
	const write = (next: string) => (setText(next), onChange(next));
	return (
		<View style={styles.bar}>
			<Icon name="magnifyingglass" size={18} tone="muted" />
			<TextInput
				ref={input}
				value={text}
				onChangeText={write}
				placeholder={placeholder}
				placeholderTextColor={color.mutedFg}
				accessibilityLabel={placeholder}
				autoCapitalize={plain ? 'none' : undefined}
				autoCorrect={!plain}
				returnKeyType="search"
				onSubmitEditing={onSubmit}
				numberOfLines={1}
				maxFontSizeMultiplier={1.3}
				{...caret}
				style={styles.input}
			/>
			{!!text && <IconButton icon="xmark" size={16} label="Clear" onPress={() => write('')} />}
		</View>
	);
}

const styles = sheet(() => ({
	bar: { flexDirection: 'row', alignItems: 'center', gap: space.m, height: touch, paddingLeft: space.l, paddingRight: 6, borderRadius: radius.full, backgroundColor: color.muted },
	input: { ...type.body, lineHeight: undefined, flex: 1, color: color.fg, padding: 0 }
}));
