import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { Platform, View, type ViewProps } from 'react-native';
import { color, hairline, radius, sheet } from './theme';

const liquid = isGlassEffectAPIAvailable();

/** A surface that floats over scrolling content: Liquid Glass where the system has it, else opaque, on Android with Material's elevation (its shadow shows in light, its lighter tone in dark). */
export function Glass({ style, interactive, ...props }: ViewProps & { interactive?: boolean }) {
	return liquid ? <GlassView isInteractive={interactive} glassEffectStyle="regular" {...props} style={[styles.shape, style]} /> : <View {...props} style={[styles.shape, styles.solid, style]} />;
}

const styles = sheet(() => ({
	shape: { borderRadius: radius.xl },
	solid: Platform.OS === 'android' ? { backgroundColor: color.raised, elevation: 3 } : { backgroundColor: color.card, borderWidth: hairline, borderColor: color.border, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } }
}));
