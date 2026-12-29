import { StyleSheet } from 'react-native';
import { usePeople } from '@/state/inbox';
import { ago } from '@web/format.ts';
import { SearchKind, type SearchResult } from '@web/gen/banda/v1/banda_pb.js';
import { projectName, titleOf } from '@web/projects.ts';
import { Avatar, color, Column, gutter, Icon, Row, space, Tap, Text } from '@/ui';

/** One search result: who, where and when, then the passage with the matched words marked. Opens the thread at it. */
export function SearchHit({ hit, project }: { hit: SearchResult; project?: boolean }) {
	const { name } = usePeople();
	const agent = hit.actor === 'agent' || hit.actor.startsWith('agent:');
	const who = agent ? 'Agent' : name(hit.actor);
	const where = `in ${titleOf({ title: hit.threadTitle })}${project ? ` · ${projectName(hit.repoUrl)}` : ''}`;
	return (
		<Tap href={`/t/${hit.threadId}?seq=${hit.seq}`} label={`${who} ${where}, ${ago(hit.time)}. ${hit.snippet.join('')}`} fills>
			<Column gap={space.xs} style={styles.hit}>
				<Row>
					{hit.kind === SearchKind.CODE ? <Icon name="terminal" size={15} tone="muted" /> : agent ? <Icon name="sparkle" size={15} tone="muted" /> : <Avatar name={who} size={18} />}
					<Text kind="foot" weight="600">
						{who}
					</Text>
					<Text kind="foot" tone="muted" numberOfLines={1} fill>
						{where}
					</Text>
					<Text kind="foot" tone="muted">
						{ago(hit.time)}
					</Text>
				</Row>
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
			</Column>
		</Tap>
	);
}

const styles = StyleSheet.create({
	hit: { paddingHorizontal: gutter, paddingVertical: space.s },
	mark: { backgroundColor: color.warningSoft }
});
