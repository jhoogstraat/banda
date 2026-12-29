import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { mentions } from '@web/compose.ts';
import { Text as Native } from 'react-native';
import { color } from '@/ui';

/** A person's text with the people and the agent it mentions marked. Goes inside a Text. */
export function MentionText({ text }: { text: string }) {
	const names = useStore(inbox, (s) => s.users.map((u) => u.name));
	const mark = { fontWeight: '600', backgroundColor: color.pressed } as const;
	return mentions(text, names).map((part, i) => (i % 2 ? <Native key={i} style={mark}>{part}</Native> : part));
}
