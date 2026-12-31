# The mobile app

Banda on a phone: a second client of the same API as the web app, built with Expo and opened in **Expo Go** on iOS and Android. This is its specification: what it does, how it is built and what it leaves out. What each feature means is in [usage.md](usage.md), which holds for the app too. To run and publish it: [development.md](development.md#the-phone-app).

## Getting it

Install Expo Go and open `exp://u.expo.dev/<project id>?channel-name=production` on the phone, with the id in `mobile/app.json`; whoever is signed in to the Expo account that owns the project also finds it in Expo Go. Then enter your Banda's address and sign in. The published app holds no secrets: every server signs people in itself. A new version loads at the next start. If Expo Go's grey gear covers a button of the app, tap it and turn **Tools button** off.

## Goal

Everything a person does in Banda from a browser, they can do from their phone, and what a phone is best at comes first: seeing what needs them and answering it in seconds. It looks and behaves like an app of the phone it runs on: on iOS system navigation, sheets, menus, swipes, haptics, Dynamic Type; on Android [Material 3](#android); light and dark on both.

The T3 Code mobile app (MIT) is the model for structure and interaction. It uses native modules of its own, which Expo Go can't load, so Banda takes its design and patterns, not its code.

## Decisions

| Topic | Decision |
|---|---|
| Runtime | Expo SDK 58 (React Native 0.88), the version the stores' Expo Go runs. It runs exactly one. |
| Native modules | Only what Expo Go bundles (`expo/bundledNativeModules.json`); anything else must be plain JavaScript. A dependency that needs a dev build is refused. |
| Navigation | Expo Router: native tabs, native stack with large titles, header items, form sheets, header search. |
| Native UI | `@expo/ui` for forms, pickers, menus, switches: SwiftUI on iOS, Jetpack Compose on Android; `expo-symbols` (SF Symbols) and Material Symbols for icons; `expo-glass-effect` for floating surfaces, with an opaque fallback; the system's dialogs to confirm. React Native views where a list or the chat needs them. |
| Look | The system's font and neutral colors, with Banda's Highlighter tokens on top: black and white, and **yellow only on what blocks a person**: its words on the marker, its dot with a dark ring, its card's main button. No theme choice (Logbook and Common room are the web's): System, Light or Dark. |
| Shared code | The web's plain modules are imported as `@web/*`, not copied. They stay free of Svelte and the DOM. |
| State | Small external stores (`useSyncExternalStore`), one per stream, as the web has. No state library. |
| Transport | Connect over `expo/fetch`, which streams responses. Streams reconnect after 1 s and at once when the app returns to the foreground (iOS cuts a suspended app's sockets), from the last seq. |
| Sign-in | The browser signs in, the app gets its own revocable token. See [Sign-in](#sign-in). |
| Terminal, highlighting | xterm.js in an Expo DOM component (a web view); code is highlighted by the web's `chat/highlight.ts` into native text. |
| Package | `mobile/`, its own pnpm package and lockfile, like `web/`. |

## Look and interaction

Taken from T3 Code's app, in Banda's terms:

- **Tabs**: a native tab bar with Threads, Decisions (with its count), Team and Settings, and the **new thread** button beside it.
- **Thread rows**: title and age on the first line, what it is up to and its project on the second, 17 pt and 15 pt text, separators inset to the title. What needs me is in full contrast, the rest recedes. Unread is a dot. States: `Waiting for you · Bash` (on the marker), `Working`, `Failed`; a thread that is just ready says nothing. The team board and a person's page have the same row.
- **Shelves**: Working, Earlier, Snoozed and Settled are single quiet lines with a count at the end of the list; a tap unfolds them.
- **Swipes and long press**: settle (leading), snooze (trailing); a long press opens the thread's menu, and on a message its own (copy, select text, use as draft). Each has a haptic.
- **Thread**: the title with a chevron opens the thread's menu; header buttons open the diff and the tools. The plan is a folded line above the composer ("1/3 done"). People's messages are bubbles on the right (mine) or left (teammates, with name and face), the agent's text is plain prose across the page, tool calls fold into one quiet row.
- **Composer**: a floating glass pill that grows with the text; `+` attaches, the model chip opens the run settings, the round button sends, or stops the agent while it works and the box is empty.
- **Sheets** for anything that returns to where I was (settings of a thread, fork, hand off, a comment); **pages** for anything I read (diff, files, terminal, pull request). A link or a notification closes the sheets in front before it opens a page, which would else be a sheet without a way back. What was written in a sheet waits on the phone until it is sent or cancelled.
- **New thread** starts on the filtered project, else the last one used, else the latest thread's, and on the branch the latest thread there started from (not one that failed). It is set when the page opens and doesn't change under a person's fingers.
- **The brief** is loaded once a visit: coming back to the tab within 30 minutes finds it as it was read.
- Text sits at 4.5:1 or better, touch targets are 44 pt, motion is under 300 ms and follows Reduce Motion. Every control has an accessibility label. Copy is the web's, word for word where the same thing is said.

## Map of the app

```
/                           server address and Sign in, or on to the threads
/(tabs)/threads             Mentioned, Needs input, Ready, shelves; project filter, search
/(tabs)/decisions           every pending decision I can make
/(tabs)/team                the brief, the board by person, races
/(tabs)/settings            You, Team, This phone (`web/src/lib/sections.ts`)
/settings/<section>         a page per section, above the tabs: one opened from a thread goes back to it
/new  /new/repo             the new-thread composer and its repository picker
/t/[id]                     a thread: chat and composer
/t/[id]/diff | files | file | terminal | browser | pull
/t/[id]/run | fork | spawn | handoff | repo | snooze | pull-create | comment      sheets
/u/[id]  /compare  /search
```

Paths match the web's where both have the page, so a link or a notification's `href` opens the same thing.

## Features

Everything in this table is in scope. "Where" is the screen in the app.

| Web feature | Where |
|---|---|
| Sidebar sections, families, races, unread, PR chip, `Waiting for…`, environment wait | Threads |
| Project filter, a teammate's threads | Threads (filter menu), `/u/[id]` |
| Search threads and messages, filters | Threads' search field, `/search` |
| Snooze (presets, custom), settle, rename | Swipes, long press, the thread's menu |
| Decisions: allow, always allow, deny with a note, edit the command, plans, questions and votes, turn requests | Decisions, and the same cards in the chat |
| Team board, morning brief, quiet people, presence, person pages | Team, `/u/[id]` |
| New thread: repository picker, no repository, branch, model, effort, profile, permission mode, files, "try N ways", each model | `/new` |
| Chat: every event kind of `events.ts`, streaming, retry line, plan, setup steps, history paging, "New since you last looked", jump to an event | `/t/[id]`, which opens at its newest event, or at `?seq=` |
| Composer: drafts, `@` mentions, `/` commands, files, camera, photos, chat mode, typing, use as draft, pending review | `/t/[id]` |
| Run settings: model, effort, profile, permission mode, Allowed list, trust, team identity | `/t/[id]/run` |
| Stop, retry, push, recreate environment, fork, sub-thread, hand off (offer, accept, decline), add or change the repository | The thread's menu and cards |
| Sub-threads, parent, fork source, race, overlaps | A strip under the thread's header |
| Diff with line comments and review, overlap marks | `/t/[id]/diff` |
| Files, terminal (owner), browser preview, pull request (create, link, edit, checks, reviews, comments, labels, reviewers, merge) | `/t/[id]/…` |
| Races: compare, what differs, pick, judge, recent races | `/compare` |
| Settings: Claude Code login (terminal) and API key, accounts, git identity, new-thread defaults, notifications, appearance, secrets, GitHub App, GitLab, team secrets, workload identity | Settings |

**Not ported, on purpose**: the Logbook and Common room themes (the app looks native), the keyboard shortcuts and command palette (search and menus do their job), landscape, creating the GitHub App (GitHub wants a form posted from a browser: the app opens the web's Settings for it; connecting an account opens the browser too). An iPad shows the phone layout.

## Sign-in

The session cookie belongs to browsers, so the app gets a token of its own, as an OAuth client of Banda would:

1. The app makes a PKCE verifier and opens `/auth/login?next=<page>` with the page `/app?challenge=…&redirect=…&device=…` (URL-encoded as a whole) in the system's sign-in browser (`ASWebAuthenticationSession`, a Custom Tab on Android).
2. The identity provider signs the person in as on the web. The web page `/app` asks: "Sign in to the Banda app on *iPhone* as Alice?". This tap is the guard: without it any link could hand a session to whoever made the link. The page shows the redirect too.
3. On **Continue** the page calls `UserService.AppAuthorize`, which checks the redirect and returns it with `?code=`, a one-time code (2 minutes, in memory). A refused redirect stays on the page, which says what to do; so does **Cancel**, and the app hears of neither.
   The browser's sign-in must be less than 10 minutes old, or the page goes through it again: an old session can't become 30 days on a phone.
4. The app trades code and verifier at `POST /auth/app/token` (JSON `{code, verifier}`) for `{token, id, user, expires}`. Any refusal is a 400 with a sentence to show, and the code is used up. The token is kept in the phone's keychain (`expo-secure-store`), and sent as `Authorization: Bearer` on every call and for `/files`. Once it no longer counts, calls fail with `unauthenticated` (`/files` with 401) and open streams end with it.

- **Any Banda**: the app takes the address of any server that knows its sign-in, with nothing to set up there. In Expo Go on iOS its redirect is always `exp://127.0.0.1/--/signin`, wherever the app was loaded from: iOS gives the answer to the app that opened the browser, whatever address follows `exp:`. On Android it is the project's own address, as Android opens it itself. A Banda from before the app is told apart by what it answers at `/auth/app/token`, and the sign-in page says that it has to be updated.
- **Redirects** allowed: `banda://signin`, `exp://<loopback or private address>[:port]/--/signin`, the published app of this repository's Expo project (`publishedApp` in `internal/api/appsession.go`), and the exact URLs in the API's `APP_REDIRECTS`, because Expo Go opens anybody's project: any other `exp://` address on the internet could be an attacker's. Only Android needs `APP_REDIRECTS`, for a tunnel or an app published to another Expo project.
- **Tokens** are random; Postgres keeps their SHA-256, the user, the device's name and the expiry: 30 days after the sign-in, not extended by use, so a person removed from the identity provider loses the app too, [at once](deployment.md#when-someone-leaves) if whoever runs Banda sees to it.
- **Signed-in phones** are listed in Settings (web and app) and can be signed out there, which also ends their open streams and their push subscription. Signing out in the app does the same for itself.
- Drafts wait on the phone for whoever wrote them to sign in again; another person's sign-in deletes them.
- **An app too old for its server**: when a call fails with `FailedPrecondition` and a message that starts with "Update the Banda app", the app shows how to update over whatever page is open, until a call works again. It stays signed in. The API answers so when the app's `CONTRACT_CURRENT` is not its own (`errOldApp` in `internal/api/auth.go`).
- A bearer token wins over any cookie the phone's networking adds.
- The app sends the server's address as `Origin`, from which `PreviewOpen` derives the preview's address.

## Notifications

The same alerts as the web's (`alerts` in `inbox.ts`), with the same kinds to turn off.

- **While the app runs**: local notifications from the inbox stream, except for the page on screen ([banners](#android) on Android). No server part.
- **While it is closed**, on iOS only: Expo Go on Android takes no pushes, so there Settings says that alerts need the app open. Apple delivers only through the app's own key, and in Expo Go that key is Expo's. So pushes go through Expo's push service, which can read them: the action and the thread's title, the same as web push carries, but not encrypted. That is a team's choice: off unless the API has `EXPO_PUSH=1` (`Me.expo_push`). The Expo project they belong to is the one in `mobile/app.json`. Without it Settings says plainly that alerts need the app open. The app subscribes with `PushSubscribe`, its Expo push token as the `endpoint` and no keys, on every start. A push carries `data: {href, kind}`, and its `collapseId` is the `href`, so a page's newer alert replaces the older one.

## Android

The same screens, routes and words, with Material 3's controls. Where the two systems differ, Android's way wins on Android.

| iOS | Android |
|---|---|
| Large titles, a search field under them | A small app bar; on Threads the search bar takes the title's place |
| New thread beside the tab bar | A floating button over Threads and Team, which shrinks to its icon while the list scrolls |
| Form sheets | Full-screen dialogs: they come up from below, with a cross on the left and what they do on the right |
| A context menu on a long press | A bottom sheet with the same entries |
| Swipe to delete a row in Settings | A ⋮ button on the row |
| Popovers, action sheets, alerts | Menus at their button, Material dialogs |
| Glass | A raised surface |
| "Share or save" on a file | Share, and Save beside it, as Android's share sheet keeps nothing on the phone |
| A key that opens the terminal's keyboard | A tap in the terminal |

- **Back** closes the innermost thing first: keyboard, menu, dialog, search or filter, the preview's last page, page. On another tab it goes to Threads, from there out of the app.
- **Links** open in a browser tab over the app, so back returns to it. Sign-in's tab has a task of its own, or it would stay in front of the app it answers.
- **Colors** are Banda's, never the wallpaper's: yellow has to keep its meaning.
- **Alerts** are banners in the app, on unless turned off, and only while Banda is on screen; Settings says so. Expo Go on Android gets no pushes, and crashes when a notification of the system's that an app made is tapped. A browser on the same phone, signed in to Banda, gets [web push](usage.md#settings).
- When the phone changes between light and dark, the open page starts anew: it scrolls to its start, and only what is kept as a draft stays. A terminal goes on.
- **A download in a preview** goes to the phone's Downloads without a question: its web view tells nobody, and no setting stops it.

**How**

- `x.android.tsx` beside `x.tsx` takes its place on Android, with the same exports. They are in `src/ui`, as a feature imports `@/ui` and never `@expo/ui`; one of its own has an Android file only where a part of it works differently, like the picture viewer. `tsconfig.android.json` checks that both have what the screens ask for.
- Android has no colors that follow light and dark by themselves. `sheet` and `themed` (`src/ui/themed.ts`) make a style once per scheme, and a page is made anew when the scheme changes (`freshPage`). So no color belongs in a plain `StyleSheet.create` or a constant, and a component whose navigation options hold one says `'use no memo'`.
- Compose content goes in `Host` (`src/ui/native.android.tsx`), which gives it Banda's colors instead of the wallpaper's.
- An icon is named after its SF Symbol; `src/ui/symbols.ts` says which Material Symbol Android shows. After adding one, `mise run mobile-symbols` fetches its drawing.
- The app draws behind the system's bars, which `KeyboardProvider` has to be told (`src/app/_layout.tsx`), or every page starts a bar too low.
- A component named `Symbol` hides the global that the React Compiler's code uses: the page fails with "undefined is not a function".

## How it is built

```
mobile/
  src/app/             routes only: the map above; the settings pages and a thread's sheets are tables (`state/pages.ts`)
  src/api/             transport, session, files
  src/state/           inbox, thread chat, team, users, drafts, preferences
  src/ui/              the design system: theme, Text, Row and Column, Tap, Fold, Card, Chip, Glass, Avatar, ThreadLine, Markdown, Code
  src/features/<area>/ screens and their parts
  src/**/*.check.ts    plain node checks, like the web's
```

**Rules**

- A route file has no logic. A feature imports `src/ui`, `src/state` and `src/api`, and of another feature only what its `index` exports.
- What an agent wrote is not trusted. Its links open through `openHref`. A preview's page runs in a web view that gets no token and no way into the app, and the terminal's only draws bytes and reports keys. A picture from another site, which would learn who looks, loads once tapped. What a tool was called with may have any shape: read it through `@web/tools.ts`.
- An approval shows the request's own input (`asked` in `@web/tools.ts`), as the stream cuts a tool call's strings at 4 KB, and says so when it shows only the start.
- Colors come from `src/ui/theme.ts`, never from a literal in a screen.
- Errors use the API's sentence, next to what failed, with the action that fixes it (principle 7). A route exports `ErrorBoundary` (`src/ui/page-error.tsx`), so one broken page leaves the others.
- Read a store with `useStore(store, pick)`, load a page's data with `useLoad`, share it between pages as a `resource` (`src/state/load.ts`), and make a person's call through `useCall` (`src/ui/use-call.ts`), which takes one tap and says what failed.
- Open links with `openHref` and tabs with `openTab` (`src/state/links.ts`): pushing a tab stacks a second set of tabs.
- Settings pages and a thread's sheets are native forms made of `src/ui/form.tsx`; a sheet starts with `threadSheet` (`src/ui/thread-gate.tsx`), as looking at one must not mark the thread read.
- No `useMemo` or `useCallback` for speed: the React Compiler is on. It knows a hook only by a name like `useX`.

**Pitfalls**

- A field for a secret has the content type `oneTimeCode` (`one-time-code` on Android) and is emptied in place, or the phone offers to keep the secret among the person's passwords.
- A context menu is expo-router's `Link.Menu`, which only a link has: `Held` (`src/ui/held.tsx`) is one that leads nowhere. `ActionSheetIOS` opens in the middle of an iPhone, so it is for a tap, not a long press.
- The native bars take light or dark from the navigation's `ThemeProvider` (`src/app/_layout.tsx`), not from the system.
- `Stack.SearchBar` starts empty: its `setText` works once the header is there, a moment after the page.
- The native header reads `Stack.Toolbar`'s children and ignores a component of ours without a word: share a menu as a function (`src/ui/project-menu.tsx`).
- A `View` with a `maxHeight` squeezes its content, so its real height can't be measured in it: see `src/features/cards/clip.tsx`.
- Hermes: `yield*` over an async iterable that fails throws an error of its own; loop with `for await`. `Link asChild` drops a `style` that is a function.

## Checks

`mise run mobile-check`: types, the `.check.ts` files and a production bundle, for both systems; CI runs it too. Sign-in, tokens and push have Go tests and e2e specs. The screens are [walked through by hand](development.md#the-phone-app).
