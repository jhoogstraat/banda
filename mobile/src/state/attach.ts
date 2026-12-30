import * as Clipboard from 'expo-clipboard';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { limits, upload, type Picked } from '@/api/files';
import { errorText } from '@/api/error';
import type { Compose, Upload } from './compose';
import type { Store } from './store';

// Files on their way into a message. Each uploads as soon as it is picked, so sending the message waits for nothing.

export type Source = 'photos' | 'camera' | 'files' | 'paste';

/** Asks for files from a source and attaches them. Resolves to what went wrong with picking, or ''. */
export async function attachFrom(store: Store<Compose>, source: Source): Promise<string> {
	const room = limits.files - store.get().files.length;
	if (room <= 0) return `A message takes at most ${limits.files} files.`;
	try {
		const picked = await pick(source, room);
		for (const p of picked.slice(0, room)) attach(store, p);
		return picked.length > room ? 'Too many files. Some were not added.' : '';
	} catch (e) {
		return errorText(e);
	}
}

async function pick(source: Source, room: number): Promise<Picked[]> {
	if (source === 'paste') {
		const image = await Clipboard.getImageAsync({ format: 'png' });
		if (!image) throw new Error('There is no picture to paste.');
		const file = new File(Paths.cache, `${Crypto.randomUUID()}.png`);
		await file.write(image.data.slice(image.data.indexOf(',') + 1), { encoding: 'base64' });
		return [{ uri: file.uri, name: 'pasted.png', mediaType: 'image/png' }];
	}
	if (source === 'files') {
		const { assets } = await DocumentPicker.getDocumentAsync({ multiple: true });
		return (assets ?? []).map((a) => ({ uri: a.uri, name: a.name, mediaType: a.mimeType ?? '' }));
	}
	if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error(`Allow the camera for this app in the ${Platform.OS === 'ios' ? 'iPhone' : 'phone'}’s Settings first.`);
	const { assets } =
		source === 'camera' ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: room });
	return (assets ?? []).map((a) => ({ uri: a.uri, name: a.fileName ?? 'photo.jpg', mediaType: a.mimeType ?? 'image/jpeg' }));
}

async function attach(store: Store<Compose>, picked: Picked) {
	const file: Upload = { ...picked, key: Crypto.randomUUID() };
	store.set({ files: [...store.get().files, file] });
	await send(store, file);
}

/** Uploads a file again after it failed. */
export function retryUpload(store: Store<Compose>, file: Upload) {
	change(store, file.key, { error: undefined });
	send(store, file);
}

export const removeFile = (store: Store<Compose>, key: string) => store.set({ files: store.get().files.filter((f) => f.key !== key) });

async function send(store: Store<Compose>, file: Upload) {
	try {
		const fits = await fit(file);
		if (new File(fits.uri).size > limits.image) throw new Error(`${file.name}: files can be at most 5 MB`);
		change(store, file.key, { ...fits, sent: await upload(fits) });
	} catch (e) {
		change(store, file.key, { error: errorText(e) });
	}
}

// Nothing happens for a file removed meanwhile.
const change = (store: Store<Compose>, key: string, change: Partial<Upload>) => store.set({ files: store.get().files.map((f) => (f.key === key ? { ...f, ...change } : f)) });

/** The longest side of a picture made smaller: as much as Claude looks at. */
const longest = 2048;

/** A picture the API takes as it is; an iPhone's own (HEIC, or larger than 5 MB) as a JPEG that fits. */
async function fit({ uri, name, mediaType }: Picked): Promise<Picked> {
	if (!mediaType.startsWith('image/') || mediaType === 'image/svg+xml') return { uri, name, mediaType };
	if (limits.images.includes(mediaType) && new File(uri).size <= limits.image) return { uri, name, mediaType };
	const full = await ImageManipulator.manipulate(uri).renderAsync();
	const scale = Math.min(1, longest / Math.max(full.width, full.height));
	const small = await ImageManipulator.manipulate(full).resize({ width: Math.round(full.width * scale) }).renderAsync();
	const jpeg = await small.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
	return { uri: jpeg.uri, name: `${name.replace(/\.\w+$/, '')}.jpg`, mediaType: 'image/jpeg' };
}
