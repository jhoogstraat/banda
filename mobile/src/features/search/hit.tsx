import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { usePeople } from '@/state/inbox';
import { ago } from '@web/format.ts';
import { SearchKind, type SearchResult } from '@web/gen/banda/v1/banda_pb.js';
import { projectName } from '@web/projects.ts';
import { Avatar, color, gutter, Icon, Text } from '@/ui';

/** One search result: who, where and when, then the passage with the matched words marked. Opens the thread at it. */
export function SearchHit({ hit, project }: { hit: SearchResult; project?: boolean }) {
	const { name } = usePeople();
	const agent = hit.actor === 'agent' || hit.actor.startsWith('agent:');
	const who = agent ? 'Agent' : name(hit.actor);
	const where = `in ${hit.threadTitle || 'Untitled thread'}${project ? ` · ${projectName(hit.repoUrl)}` : ''}`;
	return (
		<Pressable
			onPress={() => router.push(`/t/${hit.threadId}?seq=${hit.seq}`)}
			accessibilityRole="button"
			accessibilityLabel={`${who} ${where}, ${ago(hit.time)}. ${hit.snippet.join('')}`}
			style={({ pressed }) => [styles.hit, pressed && { backgroundColor: color.pressed }]}
		>
			<View style={styles.head}>
				{hit.kind === SearchKind.CODE ? <Icon name="terminal" size={15} tone="muted" /> : agent ? <Icon name="sparkle" size={15} tone="muted" /> : <Avatar name={who} size={18} />}
				<Text kind="foot" weight="600">
					{who}
				</Text>
				<Text kind="foot" tone="muted" numberOfLines={1} style={styles.where}>
					{where}
				</Text>
				<Text kind="foot" tone="muted">
					{ago(hit.time)}
				</Text>
			</View>
			<Text kind="sub" numberOfLines={3}>
				{hit.snippet.map((part, i) =>
					i % 2 ? (
						<Text key={i} kind="sub" weight="700" style={styles.mark}>
							{part}
						</Text>
					) : (
						part
					)
				)}
			</Text>
		</Pressable>
	);
}

const styles = StyleSheet.create({
	hit: { paddingHorizontal: gutter, paddingVertical: 10, gap: 3 },
	head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
	where: { flex: 1 },
	mark: { backgroundColor: color.warningSoft }
});
