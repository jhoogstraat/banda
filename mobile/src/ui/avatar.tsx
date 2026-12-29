import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { initials } from '@web/format.ts';
import { Text } from './text';

/** A person keeps their color everywhere, the same as on the web, so faces are told apart before names are read. */
const hue = (name: string) => [...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 0);

export const Avatar = memo(function Avatar({ name, size = 28 }: { name: string; size?: number }) {
	return (
		<View style={[styles.face, { width: size, height: size, borderRadius: size / 2, backgroundColor: `hsla(${hue(name)}, 55%, 52%, 0.3)` }]} accessible accessibilityLabel={name}>
			<Text allowFontScaling={false} weight="600" style={{ fontSize: size * 0.4, lineHeight: size * 0.5 }}>
				{initials(name)}
			</Text>
		</View>
	);
});

const styles = StyleSheet.create({ face: { alignItems: 'center', justifyContent: 'center' } });
