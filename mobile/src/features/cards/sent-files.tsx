import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { fileSize } from '@web/chat-text.ts';
import type { Attachment } from '@web/gen/banda/v1/banda_pb.js';
import { fileSource } from '@/api/files';
import { color, hairline, Icon, radius, Row, space, Tap, Text, touch } from '@/ui';
import { FileViewer, isPicture } from './file-viewer';

/** The files of a posted message: pictures as thumbnails, texts by name. A tap opens one. */
export function SentFiles({ files, end }: { files: Attachment[]; end?: boolean }) {
	const [shown, setShown] = useState<Attachment>();
	return (
		<Row wrap style={[styles.files, end && styles.end]}>
			{files.map((f) => {
				const picture = isPicture(f);
				return (
					<Tap key={f.id} accessibilityRole={picture ? 'imagebutton' : 'button'} label={f.name} onPress={() => setShown(f)} style={styles.file}>
						{picture ? (
							<Image source={fileSource(f.id)} style={styles.picture} contentFit="cover" transition={150} accessibilityIgnoresInvertColors />
						) : (
							<Row style={styles.named}>
								<Icon name="doc.text" size={16} tone="muted" />
								<Text kind="sub" numberOfLines={1} shrink>
									{f.name}
								</Text>
								<Text kind="foot" tone="muted">
									{fileSize(f.size)}
								</Text>
							</Row>
						)}
					</Tap>
				);
			})}
			{shown && <FileViewer file={shown} files={files} onClose={() => setShown(undefined)} />}
		</Row>
	);
}

const styles = StyleSheet.create({
	files: { maxWidth: '100%' },
	end: { justifyContent: 'flex-end' },
	file: { maxWidth: '100%', borderRadius: radius.m, borderCurve: 'continuous', overflow: 'hidden', borderWidth: hairline, borderColor: color.border },
	named: { minHeight: touch, paddingHorizontal: space.m },
	picture: { width: 112, height: 112, backgroundColor: color.muted }
});
