import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openHref } from '@/state/links';
import { dismiss, notify } from '@/state/notify';
import { useStore } from '@/state/store';
import { Column, Glass, gutter, haptic, IconButton, Row, sheet, space, Tap, Text } from '@/ui';

const stays = 8000;

/** An alert over whatever page is open, where Android shows its own. A tap opens what it is about. */
export function Banner() {
	const alert = useStore(notify, (s) => s.alert);
	const { top } = useSafeAreaInsets();
	useEffect(() => {
		if (!alert) return;
		haptic.tap();
		const timer = setTimeout(() => dismiss(), stays);
		return () => clearTimeout(timer);
	}, [alert]);
	if (!alert) return null;
	const open = () => {
		dismiss();
		void openHref(alert.href);
	};
	return (
		<Animated.View key={alert.href + alert.title} entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(150)} style={[styles.place, { top: top + space.s }]}>
			<Glass>
				<Row gap={0}>
					<View style={styles.fill} accessibilityLiveRegion="polite">
						<Tap label={`${alert.title}: ${alert.body}`} hint="Opens it" onPress={open} style={styles.words}>
							<Column gap={0}>
								<Text weight="600" numberOfLines={2}>{alert.title}</Text>
								<Text kind="sub" tone="muted" numberOfLines={2}>{alert.body}</Text>
							</Column>
						</Tap>
					</View>
					<IconButton icon="xmark" label="Dismiss" tone="muted" onPress={() => dismiss()} style={styles.close} />
				</Row>
			</Glass>
		</Animated.View>
	);
}

const styles = sheet(() => ({
	place: { position: 'absolute', left: gutter, right: gutter },
	fill: { flex: 1 },
	words: { paddingLeft: space.l, paddingVertical: space.m },
	close: { marginHorizontal: space.s }
}));
