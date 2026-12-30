import { fromJson } from '@bufbuild/protobuf';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform, Share, ToastAndroid } from 'react-native';
import { fetch } from 'expo/fetch';
import { AttachmentSchema, type Attachment } from '@web/gen/banda/v1/banda_pb.js';
import type { SFSymbol } from '@/ui/symbols';
import { authHeaders, server } from './session';

/** What the API takes (internal/api/attachments.go). */
export const limits = { files: 5, image: 5 << 20, images: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] };

export type Picked = { uri: string; name: string; mediaType: string };

/** Uploads a file to attach to a message. */
export async function upload({ uri, name, mediaType }: Picked): Promise<Attachment> {
	const res = await fetch(`${server()}/files?name=${encodeURIComponent(name)}`, {
		method: 'POST',
		headers: { ...authHeaders(), 'Content-Type': mediaType || 'application/octet-stream' },
		credentials: 'omit',
		body: await new File(uri).bytes()
	});
	if (!res.ok) throw new Error(`${name}: ${(await res.text()).trim()}`);
	return fromJson(AttachmentSchema, await res.json());
}

/** An attachment as a file on this phone, under its own name. */
async function downloaded({ id, name }: Attachment) {
	const dir = new Directory(Paths.cache, 'files', id);
	dir.create({ intermediates: true, idempotent: true });
	const at = new File(dir, name.replace(/[/\\:]|^\.+/g, '_') || 'file');
	if (!at.exists) await File.downloadFileAsync(`${server()}/files/${id}`, at, { headers: authHeaders() });
	return at;
}

type Handing = { label: string; icon: SFSymbol; run: (file: Attachment) => Promise<unknown> };

/** Android's share sheet has no way to keep a file on the phone, so saving is beside it, in a folder the person picks. */
async function save(file: Attachment) {
	const at = await downloaded(file);
	const folder = await Directory.pickDirectoryAsync().catch(() => undefined); // cancelled
	if (!folder) return;
	folder.createFile(at.name, file.mediaType).write(await at.bytes());
	ToastAndroid.show('Saved', ToastAndroid.SHORT);
}

/** The ways to hand an attachment to the system. */
export const handings: Handing[] =
	Platform.OS === 'ios'
		? [{ label: 'Share or save', icon: 'square.and.arrow.up', run: async (file) => Share.share({ url: (await downloaded(file)).uri }) }]
		: [
				// React Native's own shares only text on Android.
				{ label: 'Share', icon: 'square.and.arrow.up', run: async (file) => Sharing.shareAsync((await downloaded(file)).uri, { mimeType: file.mediaType }) },
				{ label: 'Save', icon: 'square.and.arrow.down', run: save }
			];

/** An attachment as an expo-image source. */
export const fileSource = (id: string) => ({ uri: `${server()}/files/${id}`, headers: authHeaders(), cacheKey: id });
