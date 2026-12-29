import { use, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, space } from '@/ui';
import { Hold } from './hold';

/** Shows the top of something long, and all of it on demand: a card's buttons stay near what they decide on. */
export function Clip({ height, more, children }: { height: number; more: string; children: ReactNode }) {
	const hold = use(Hold);
	const [all, setAll] = useState(false);
	const [full, setFull] = useState(0);
	const cut = !all && full > height;
	return (
		<View style={styles.box}>
			{/* Doesn't scroll: only here the content keeps its own height, which a view with a limit squeezes. */}
			<ScrollView scrollEnabled={false} style={!all && { maxHeight: height }} onContentSizeChange={(_width, h) => setFull(h)}>
				{children}
			</ScrollView>
			{cut && <Button title={more} icon="chevron.down" small onPress={() => (hold(), setAll(true))} />}
		</View>
	);
}

const styles = StyleSheet.create({ box: { gap: space.s } });
