import { fromJson } from '@bufbuild/protobuf';
import { Directory, File, Paths } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import { AttachmentSchema, type Attachment } from '@web/gen/banda/v1/banda_pb.js';
import { authHeaders, server } from './session';

/** What the API takes (internal/api/attachments.go). */
export const limits = { files: 5, image: 5 << 20, text: 256 << 10, images: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] };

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

/** An attachment as a file on this phone, under its own name, for iOS to share. Returns its address. */
export async function downloaded({ id, name }: Attachment) {
	const dir = new Directory(Paths.cache, 'files', id);
	dir.create({ intermediates: true, idempotent: true });
	const at = new File(dir, name.replace(/[/\\:]|^\.+/g, '_') || 'file');
	if (!at.exists) await File.downloadFileAsync(`${server()}/files/${id}`, at, { headers: authHeaders() });
	return at.uri;
}

/** An attachment as an expo-image source. */
export const fileSource = (id: string) => ({ uri: `${server()}/files/${id}`, headers: authHeaders(), cacheKey: id });
