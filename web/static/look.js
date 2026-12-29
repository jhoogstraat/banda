// The mode and theme from Settings (look.svelte.ts), before the app loads so light doesn't flash dark. A file of its own,
// loaded by app.html: the Content-Security-Policy runs no inline script but SvelteKit's.
const mode = localStorage.getItem('mode-watcher-mode') ?? 'dark';
if (mode === 'light' || (mode === 'system' && matchMedia('(prefers-color-scheme: light)').matches)) document.documentElement.classList.remove('dark');
const theme = localStorage.getItem('mode-watcher-theme');
if (theme) document.documentElement.dataset.theme = theme;
