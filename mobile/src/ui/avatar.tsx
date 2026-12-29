import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { hue, initials } from '@web/format.ts';
import { Text } from './text';

/** A person: their initials on their color, the same as on the web. */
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
