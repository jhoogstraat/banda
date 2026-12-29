import BotIcon from '@lucide/svelte/icons/bot';
import FilePenIcon from '@lucide/svelte/icons/file-pen';
import FilePlusIcon from '@lucide/svelte/icons/file-plus';
import FileTextIcon from '@lucide/svelte/icons/file-text';
import GlobeIcon from '@lucide/svelte/icons/globe';
import ListTodoIcon from '@lucide/svelte/icons/list-todo';
import SearchIcon from '@lucide/svelte/icons/search';
import TerminalIcon from '@lucide/svelte/icons/terminal';
import WrenchIcon from '@lucide/svelte/icons/wrench';

export const icons: Record<string, typeof WrenchIcon> = {
	Bash: TerminalIcon,
	Read: FileTextIcon,
	Write: FilePlusIcon,
	Edit: FilePenIcon,
	MultiEdit: FilePenIcon,
	Grep: SearchIcon,
	Glob: SearchIcon,
	WebFetch: GlobeIcon,
	WebSearch: GlobeIcon,
	Task: BotIcon,
	Agent: BotIcon,
	TaskCreate: ListTodoIcon,
	TaskUpdate: ListTodoIcon
};
