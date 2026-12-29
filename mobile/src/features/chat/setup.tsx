import { SetupState, type SetupStep } from '@web/gen/banda/v1/banda_pb.js';
import { lines } from '@web/tools.ts';
import { Output, Spinner } from '@/features/cards';
import { Icon, type SFSymbol, type Tone } from '@/ui';
import { Folded, Quiet } from './quiet';

const looks: Partial<Record<SetupState, [icon: SFSymbol, tone: Tone, says: string]>> = {
	[SetupState.DONE]: ['checkmark', 'success', ''],
	[SetupState.FAILED]: ['xmark.circle', 'destructive', 'failed'],
	[SetupState.SKIPPED]: ['minus.circle', 'muted', 'skipped']
};

/** How the environment was set up, a line per step; its output opens under it. */
export const Setup = ({ steps, id }: { steps: SetupStep[]; id: number }) =>
	steps.map((step) => {
		const [icon, tone, says] = looks[step.state] ?? [];
		const failed = says === 'failed';
		return (
			<Folded
				key={step.id}
				id={`${id}/${step.id}`}
				label={[step.title, icon ? says : 'running'].filter(Boolean).join(', ')}
				head={
					<>
						{icon ? <Icon name={icon} size={14} tone={tone} /> : <Spinner />}
						<Quiet text={says === 'skipped' ? `${step.title} (skipped)` : step.title} strong={failed} fill />
					</>
				}
			>
				{step.output && <Output lines={lines(step.output)} tone={failed ? 'destructive' : 'default'} />}
			</Folded>
		);
	});
