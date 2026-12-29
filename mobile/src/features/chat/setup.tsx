import { View } from 'react-native';
import { SetupState, type SetupStep } from '@web/gen/banda/v1/banda_pb.js';
import { lines } from '@web/tools.ts';
import { Output } from '@/features/cards';
import { Icon } from '@/ui';
import { Fold, Quiet, Spinner } from './fold';

/** How the environment was set up, a line per step; its output opens under it. */
export const Setup = ({ steps, id }: { steps: SetupStep[]; id: number }) => <View>{steps.map((step) => <SetupRow key={step.id} step={step} id={`${id}/${step.id}`} />)}</View>;

function SetupRow({ step, id }: { step: SetupStep; id: string }) {
	const failed = step.state === SetupState.FAILED;
	const skipped = step.state === SetupState.SKIPPED;
	const title = `${step.title}${skipped ? ' (skipped)' : ''}`;
	return (
		<Fold
			id={id}
			label={[title, failed && 'failed', step.state === SetupState.RUNNING && 'running'].filter(Boolean).join(', ')}
			head={
				<>
					{step.state === SetupState.RUNNING ? <Spinner /> : <Icon name={failed ? 'xmark.circle' : skipped ? 'minus.circle' : 'checkmark'} size={14} tone={failed ? 'destructive' : skipped ? 'muted' : 'success'} />}
					<Quiet text={title} strong={failed} fill />
				</>
			}
		>
			{step.output ? <Output lines={lines(step.output)} tone={failed ? 'destructive' : 'default'} /> : undefined}
		</Fold>
	);
}
