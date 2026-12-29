import { settingsApi } from '@/api/client';
import { settings } from '@/state/settings';
import { useResource } from '@/state/use-load';
import { SecretsForm } from './secrets';

/** In every thread of every teammate; anyone may replace or delete them. */
export function TeamSecretsScreen() {
	const { data, error, reload } = useResource(settings);
	return (
		<SecretsForm
			title="Team secrets"
			note="In every teammate’s threads; a personal secret of the same name wins."
			secrets={data?.teamSecrets}
			loadError={error}
			reload={reload}
			set={(name, value) => settingsApi.setSecret({ name, value, team: true })}
			remove={(name) => settingsApi.deleteSecret({ name, team: true })}
			gone="Everyone’s environments started afterwards won’t have it."
		/>
	);
}
