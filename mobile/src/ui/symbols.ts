/**
 * Every icon of the app: its SF Symbol, and the Material Symbol Android shows for it (`!`: filled). The app names icons
 * by the SF Symbol. After a change `mise run mobile-symbols` fetches Android's drawings into drawings.android.ts.
 */
export const symbols = {
	'app.connected.to.app.below.fill': 'hub', archivebox: 'inventory_2', 'arrow.clockwise': 'refresh', 'arrow.counterclockwise': 'restart_alt', 'arrow.down': 'arrow_downward', 'arrow.down.circle': 'arrow_circle_down',
	'arrow.down.right.and.arrow.up.left': 'close_fullscreen', 'arrow.left': 'arrow_back', 'arrow.left.arrow.right': 'swap_horiz', 'arrow.right': 'arrow_forward', 'arrow.triangle.branch': 'fork_right', 'arrow.triangle.merge': 'merge',
	'arrow.triangle.pull': 'call_merge', 'arrow.turn.down.right': 'subdirectory_arrow_right', 'arrow.turn.left.up': 'arrow_left_alt', 'arrow.up': 'arrow_upward', 'arrow.up.right': 'open_in_new', 'arrow.up.to.line': 'publish',
	'arrow.uturn.backward.circle': 'undo', bell: 'notifications', 'bolt.slash': 'flash_off', 'book.closed': 'menu_book', brain: 'psychology', 'bubble.left.and.bubble.right': 'forum', 'bubble.left.and.text.bubble.right': 'forum',
	'bubble.left.and.text.bubble.right.fill': 'forum!', calendar: 'calendar_today', camera: 'photo_camera', checklist: 'checklist', checkmark: 'check', 'checkmark.circle': 'check_circle', 'checkmark.circle.fill': 'check_circle!',
	'checkmark.square': 'check_box', 'checkmark.square.fill': 'check_box!', 'chevron.down': 'keyboard_arrow_down', 'chevron.left': 'chevron_left', 'chevron.right': 'chevron_right', 'chevron.up.chevron.down': 'arrow_drop_down',
	circle: 'radio_button_unchecked', 'circle.dashed': 'pending', 'circle.dotted.circle': 'progress_activity', 'circle.fill': 'circle!', 'circle.inset.filled': 'radio_button_checked', 'circle.lefthalf.filled': 'contrast', clock: 'schedule',
	cpu: 'memory', doc: 'draft', 'doc.badge.plus': 'note_add', 'doc.on.clipboard': 'content_paste', 'doc.on.doc': 'content_copy', 'doc.text': 'description', ellipsis: 'more_vert', 'exclamationmark.circle': 'error',
	'exclamationmark.triangle': 'warning', 'flag.checkered': 'sports_score', 'eye.slash': 'visibility_off', folder: 'folder', 'folder.badge.plus': 'create_new_folder', 'folder.fill': 'folder!', gearshape: 'settings', 'gearshape.fill': 'settings!', globe: 'language',
	hammer: 'construction', 'hand.raised': 'front_hand', 'hand.raised.fill': 'front_hand!', 'icloud.slash': 'cloud_off', 'info.circle': 'info', iphone: 'mobile', key: 'key', 'key.horizontal': 'vpn_key', keyboard: 'keyboard', 'keyboard.chevron.compact.down': 'keyboard_hide',
	'largecircle.fill.circle': 'radio_button_checked', 'line.3.horizontal.decrease': 'filter_list', 'line.3.horizontal.decrease.circle.fill': 'filter_alt!', link: 'link', 'list.bullet': 'format_list_bulleted', 'list.clipboard': 'assignment',
	lock: 'lock', macwindow: 'web_asset', magnifyingglass: 'search', 'minus.circle': 'do_not_disturb_on', 'moon.zzz': 'snooze', paperclip: 'attach_file', paperplane: 'send', 'pause.circle': 'pause_circle', 'pause.fill': 'pause!', pencil: 'edit', 'person.2': 'group',
	'person.2.fill': 'group!', 'person.badge.key': 'passkey', 'person.crop.circle': 'account_circle', 'person.crop.circle.badge.checkmark': 'how_to_reg', 'person.crop.circle.badge.plus': 'person_add',
	'person.crop.circle.badge.questionmark': 'person_search', 'person.crop.circle.badge.xmark': 'person_off', 'person.text.rectangle': 'id_card', photo: 'image', 'photo.on.rectangle': 'photo_library', plus: 'add',
	'plus.forwardslash.minus': 'difference', 'plus.square.on.square': 'library_add', powerplug: 'power', 'questionmark.bubble': 'help', 'questionmark.folder': 'folder_off', 'rectangle.compress.vertical': 'unfold_less',
	'rectangle.expand.vertical': 'unfold_more', safari: 'open_in_browser', scissors: 'content_cut', 'selection.pin.in.out': 'text_select_start', shield: 'shield', shippingbox: 'package_2', signature: 'signature', 'slider.horizontal.3': 'tune',
	sparkle: 'wand_stars', sparkles: 'wand_stars', 'square.and.arrow.down': 'download', 'square.and.arrow.up': 'share', 'square.and.pencil': 'edit_square', 'square.dashed': 'select', square: 'check_box_outline_blank', 'stop.fill': 'stop!', tag: 'label', terminal: 'terminal',
	'text.append': 'wrap_text', 'text.bubble': 'chat_bubble', 'text.magnifyingglass': 'manage_search', 'tray.and.arrow.up': 'unarchive', trophy: 'trophy', 'trophy.fill': 'trophy!', wrench: 'build', xmark: 'close', 'xmark.circle': 'cancel',
	'xmark.circle.fill': 'cancel!', 'xmark.square': 'disabled_by_default'
} as const;

export type SFSymbol = keyof typeof symbols;

/** The ones the tab bar shows. */
export const tabSymbols = ['bubble.left.and.text.bubble.right', 'bubble.left.and.text.bubble.right.fill', 'hand.raised', 'hand.raised.fill', 'person.2', 'person.2.fill', 'gearshape', 'gearshape.fill'] as const;
