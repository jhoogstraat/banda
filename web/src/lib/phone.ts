import { MediaQuery } from 'svelte/reactivity';

/** The narrow layout, where the sidebar is a drawer and the right pane a layer of its own. */
export const phone = new MediaQuery('max-width: 767px');
