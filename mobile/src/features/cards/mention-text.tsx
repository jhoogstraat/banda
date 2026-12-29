import { Text as Native, StyleSheet } from 'react-native';
import { inbox } from '@/state/inbox';
import { useStore } from '@/state/store';
import { color } from '@/ui';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A person's text with the people and the agent it mentions marked. Goes inside a Text. */
export function MentionText({ text }: { text: string }) {
	const names = useStore(inbox, (s) => s.users.map((u) => u.name).filter(Boolean));
	if (!text.includes('@')) return text;
	// Longest names first, so "@bobby" is not cut at "@bob". The capture group makes odd parts the mentions.
	const mention = new RegExp(`(@(?:${['agent\\b', ...[...names].sort((a, b) => b.length - a.length).map(escape)].join('|')}))`, 'g');
	return text.split(mention).map((part, i) =>
		i % 2 ? (
			<Native key={i} style={styles.mention}>
				{part}
			</Native>
		) : (
			part
		)
	);
}

const styles = StyleSheet.create({ mention: { fontWeight: '600', backgroundColor: color.pressed } });
