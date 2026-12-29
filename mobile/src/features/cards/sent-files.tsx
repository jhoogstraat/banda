import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { fileSize } from '@web/chat-text.ts';
import type { Attachment } from '@web/gen/banda/v1/banda_pb.js';
import { fileSource } from '@/api/files';
import { color, hairline, Icon, radius, space, Text, touch } from '@/ui';
import { FileViewer, isPicture } from './file-viewer';

/** The files of a posted message: pictures as thumbnails, texts by name. A tap opens one. */
export function SentFiles({ files, end }: { files: Attachment[]; end?: boolean }) {
	const [shown, setShown] = useState<Attachment>();
	return (
		<View style={[styles.files, end && styles.end]}>
			{files.map((f) => {
				const picture = isPicture(f);
				return (
					<Pressable key={f.id} accessibilityRole={picture ? 'imagebutton' : 'button'} accessibilityLabel={f.name} onPress={() => setShown(f)} style={({ pressed }) => [styles.file, !picture && styles.named, pressed && { opacity: 0.7 }]}>
						{picture ? (
							<Image source={fileSource(f.id)} style={styles.picture} contentFit="cover" transition={150} accessibilityIgnoresInvertColors />
						) : (
							<>
								<Icon name="doc.text" size={16} tone="muted" />
								<Text kind="sub" numberOfLines={1} style={styles.name}>
									{f.name}
								</Text>
								<Text kind="foot" tone="muted">
									{fileSize(f.size)}
								</Text>
							</>
						)}
					</Pressable>
				);
			})}
			{shown && <FileViewer file={shown} files={files} onClose={() => setShown(undefined)} />}
		</View>
	);
}

const styles = StyleSheet.create({
	files: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s, maxWidth: '100%' },
	end: { justifyContent: 'flex-end' },
	file: { borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden', borderWidth: hairline, borderColor: color.border },
	named: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: touch, paddingHorizontal: space.m, maxWidth: '100%' },
	name: { flexShrink: 1 },
	picture: { width: 112, height: 112, backgroundColor: color.muted }
});
