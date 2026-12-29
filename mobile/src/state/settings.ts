import { settingsApi } from '@/api/client';
import { resource } from './load';

// My settings and the forges, shared by the settings pages, so a change on one shows on the others.
export const settings = resource((signal) => settingsApi.getSettings({}, { signal }));
export const forges = resource((signal) => settingsApi.getForges({}, { signal }));
export const identity = resource((signal) => settingsApi.getWorkloadIdentity({}, { signal }));

/** For the next person to sign in. */
export const clearSettings = () => [settings, forges, identity].forEach((r) => r.clear());
