import { Host, Button, Image as SwiftImage, Menu } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled as off, foregroundStyle, frame } from '@expo/ui/swift-ui/modifiers';
import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { Source } from '@/state/attach';
import type { Upload } from '@/state/compose';
import { fileSource } from '@/api/files';
import { ErrorText } from './card';
import { Icon } from './icon';
import { Text } from './text';
import { color, radius, space, touch } from './theme';

/** Where a file comes from, as the items of a menu. */
export const Sources = ({ onPick }: { onPick: (source: Source) => void }) => (
	<>
		<Button label="Photo library" systemImage="photo.on.rectangle" onPress={() => onPick('photos')} />
		<Button label="Camera" systemImage="camera" onPress={() => onPick('camera')} />
		<Button label="Files" systemImage="folder" onPress={() => onPick('files')} />
		<Button label="Paste picture" systemImage="doc.on.clipboard" onPress={() => onPick('paste')} />
	</>
);

/** The "+" beside a message. */
export const AttachMenu = ({ onPick, disabled }: { onPick: (source: Source) => void; disabled?: boolean }) => (
	<Host style={styles.plus}>
		<Menu
			label={<SwiftImage systemName="plus" size={18} modifiers={[foregroundStyle(color.fg), frame({ width: touch, height: touch })]} />}
			modifiers={[accessibilityLabel('Attach images or text files'), off(!!disabled)]}
		>
			<Sources onPick={onPick} />
		</Menu>
	</Host>
);

type Props = { files: Upload[]; onRemove: (key: string) => void; onRetry: (file: Upload) => void };

/** The files of the message being written: a picture as itself, anything else by name. A tap tries a failed one again, and why it failed stands below. */
export function Attachments({ files, onRemove, onRetry }: Props) {
	if (!files.length) return null;
	const failed = files.filter((f) => f.error);
	return (
		<View>
			<ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={styles.strip}>
				{files.map((f) => {
					const picture = f.mediaType.startsWith('image/');
					const state = f.error ? 'failed, tap to try again' : f.sent ? '' : 'uploading';
					const sign = f.error ? <Icon name="arrow.clockwise" size={picture ? 18 : 16} color={picture ? color.onScrim : color.destructive} /> : <ActivityIndicator size="small" color={picture ? color.onScrim : color.fg} />;
					return (
						<View key={f.key}>
							<Pressable disabled={!f.error} onPress={() => onRetry(f)} accessibilityRole={f.error ? 'button' : 'image'} accessibilityLabel={[f.name, state].filter(Boolean).join(', ')} style={[styles.file, picture ? styles.picture : styles.named, !!f.error && styles.failed]}>
								{picture ? (
									<>
										<Image source={f.uri ? f.uri : fileSource(f.sent!.id)} style={StyleSheet.absoluteFill} contentFit="cover" accessibilityIgnoresInvertColors />
										{!!state && <View style={styles.state}>{sign}</View>}
									</>
								) : (
									<>
										{state ? sign : <Icon name="doc.text" size={16} tone="muted" />}
										<Text kind="foot" numberOfLines={1} ellipsizeMode="middle" maxFontSizeMultiplier={1.6} style={styles.name}>
											{f.name}
										</Text>
									</>
								)}
							</Pressable>
							<Pressable accessibilityRole="button" accessibilityLabel={`Remove ${f.name}`} hitSlop={12} onPress={() => onRemove(f.key)} style={styles.remove}>
								<Icon name="xmark" size={9} color={color.onPrimary} weight="bold" />
							</Pressable>
						</View>
					);
				})}
			</ScrollView>
			{failed.map((f) => (
				<ErrorText key={f.key} text={f.error} style={styles.why} />
			))}
		</View>
	);
}

const styles = StyleSheet.create({
	plus: { width: touch, height: touch },
	strip: { gap: space.m, paddingHorizontal: space.m, paddingTop: space.m, paddingBottom: space.xs },
	file: { height: 60, borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: color.muted },
	picture: { width: 60 },
	named: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.m, maxWidth: 180 },
	name: { flexShrink: 1 },
	failed: { borderWidth: 1.5, borderColor: color.destructive },
	state: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: color.scrim },
	why: { paddingHorizontal: space.m, paddingTop: space.xs },
	remove: { position: 'absolute', top: -7, right: -7, width: 22, height: 22, borderRadius: radius.full, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' }
});
