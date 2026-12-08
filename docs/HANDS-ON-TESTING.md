# Hands-on testing of the packaged app over CDP

How to drive the built `binnacle.app` from a script when nobody can click it. Used on 2026-12-07 for a pass over the packaged build (launch, sheets, worktree list, terminal, chat, gate, diff, quit).

All input here is synthetic. It proves what the renderer does with an event, not that a real mouse or keyboard reaches it.

## Launch

Build with `npm run package`, then start the bundle with its own profile and a debugging port bound to loopback:

```bash
open -g -n out/mac-arm64/binnacle.app --args --user-data-dir="$PROFILE" --remote-debugging-port=9333 --remote-debugging-address=127.0.0.1
```

- `$PROFILE` is an empty scratch folder outside the repo. A fresh one shows the first-run sheets; reuse it to test what persists.
- To get a project without the native folder picker, write `projects.json` into the profile before launch: `{ "version": 1, "projects": [{ "root": "<absolute path of a scratch repo>" }] }`.
- The fuses `RunAsNode` and `EnableNodeCliInspectArguments` are off, so Playwright's `_electron.launch` does not apply. The production bundle still accepts `--remote-debugging-port`; that is a finding, not a feature to rely on.

## Drive

Node's built-in `fetch` and `WebSocket` are enough; no dependency is needed.

```js
const PORT = 9333;
const list = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json()).catch(() => []);
let pages = [];
// The port answers a few seconds after `open` returns.
for (let i = 0; i < 60 && pages.length === 0; i++) {
  pages = (await list()).filter(t => t.type === 'page');
  if (pages.length === 0) await new Promise(resolve => setTimeout(resolve, 250));
}
const ws = new WebSocket(pages.find(t => t.url.includes('index.html')).webSocketDebuggerUrl);
await new Promise(resolve => (ws.onopen = resolve));

let lastId = 0;
const waiting = new Map();
ws.onmessage = m => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
const send = (method, params = {}) => new Promise(resolve => {
  const id = ++lastId;
  waiting.set(id, resolve);
  setTimeout(() => waiting.delete(id) && resolve({ timeout: true }), 4000);
  ws.send(JSON.stringify({ id, method, params }));
});
```

| Need | CDP call |
|---|---|
| Read the screen | `Runtime.evaluate` with `document.body.innerText`, or `document.activeElement` for focus |
| Click | find the element's centre with `getBoundingClientRect()`, then `Input.dispatchMouseEvent` `mouseMoved`, `mousePressed`, `mouseReleased` |
| Type text | `Input.insertText` |
| Press a key | `Input.dispatchKeyEvent` `keyDown` then `keyUp`, with `nativeVirtualKeyCode` set to the macOS key code (Escape 53, Tab 48, Enter 36, Space 49) |
| Screenshot | `Page.captureScreenshot` |
| Light or dark | `Emulation.setEmulatedMedia` with `prefers-color-scheme` |
| Narrow window | `Emulation.setDeviceMetricsOverride` (1000 and 850 px cross the rail thresholds in `src/renderer/state/layout.ts`) |
| Quit | `Browser.close` on the browser socket from `/json/version` |

The owner window is its own page target with a `data:` URL; list the targets again after it opens. (The pass itself drove a build whose confirm sheet had a URL containing `owner-confirm`; that window was removed in the merge of 2026-12-07.)

## What this cannot test

- Native modality, the window close control, the native folder picker and the Close-only dialog.
- Real window resize: Electron does not implement `Browser.getWindowForTarget`.
- Menu shortcuts, so far. Key events for cmd+F, shift+cmd+P, cmd+comma, cmd+R, cmd+W, cmd+A and cmd+C had no visible effect in this pass; the cause is not established. Palette, find and preferences stayed untested, and cmd+Q was not sent.
- IME input, VoiceOver, Gatekeeper and signing.
- By hand only, for the same reasons: the quit question with a live session (close the window, cmd+Q and the menu each ask once; Cancel leaves the session running), the re-read of projects when the window gains focus (the hidden window gets no focus event), the terminal find bar and the palette (menu shortcuts), the terminal's screen reader setting with VoiceOver, and the waiting notification with a Korean folder name.

## Traps

- A call whose action closes the target window never gets a reply. Keep the per-call timeout.
- Set `nativeVirtualKeyCode` to the macOS code. A batch sent with Windows codes did not behave as intended.
- `~/Library/Logs/binnacle/main.log` is shared by every running instance and its lines carry no pid. Attribute lines by time, and close other instances first if you can.
- Wait for one step to settle before the next. Overlapping steps made the early-press and typed-character checks inconclusive.
- A macOS permission dialog is not part of the page. List on-screen windows owned by `UserNotificationCenter` (`CGWindowListCopyWindowInfo`) to see one. Only the person at the computer answers it.

## When chat sits in "working"

The tab shows no cause while its `claude` is blocked (before the first reply it also says "claude: sign-in not read yet"), so look outside the app.

1. Read the session transcript in `~/.claude/projects/<project-slug>/<sessionId>.jsonl`. The gaps between `queue-operation`, `user`, the `UserPromptSubmit` attachment, `api-request` and `assistant` say which stage is slow. No file at all means `claude` stalled before the first prompt.
2. Check for a pending macOS dialog. On 2026-12-07 the first chat message hung for over three minutes. The cause was reproduced after `tccutil reset SystemPolicyDocumentsFolder <bundle id>`: the chat stalled again behind "binnacle would like to access files in your Documents folder", and `sample <pid> 3` showed one thread of `claude` in `openat` for the whole sample. The user's settings added a folder under `~/Documents` and a prompt hook read notes there. After Allow the same message answered in 9 s.
3. macOS asked again once, on the first launch after a rebuild changed the signature form (`linker-signed` with identifier `Electron` to a sealed ad-hoc signature with the bundle id). Later rebuilds and new paths did not ask. The mechanism is not established.
4. Replay the same start outside the app: call the SDK's `query()` with the options from `src/main/chat/chatQuery.ts` plus `extraArgs: { 'debug-file': <path> }`. The debug log times each hooks module and the API's first byte. If the replay is as slow as the app, the cause is not binnacle. A 104 s answer on 2026-12-07 replayed the same way while the load average was above 250.

## Confirmation records and the Keychain

This check is for the owner to run by hand on a release build (`npm run package`, or an installed release), without CDP and without an agent. A development or smoke build never touches the Keychain and asks for every confirmation at each launch (DESIGN, "Confirmation records are authenticated"). It uses the real Keychain, which no agent, test or smoke run may touch. The user-data folder is `~/Library/Application Support/binnacle`; the log is `~/Library/Logs/binnacle/main.log`. Quit every other binnacle first. Note what you see at each step, including the exact text of any system prompt.

1. First launch of this build over an older one. Expected: binnacle asks again, once, for every confirmation it held: the data-directory sheet, `CLAUDE_CODE_PLUGIN_DIRS` if you set it, and each pinned credential helper. Older records carry no MAC, so this is meant to happen. `main.log` has `confirmation_key.unusable` with `cause: "missing"` and `confirmations.checked` with `unsigned` for each record you had. Confirm each one. After the first confirmation `confirmation-key.bin` appears in the user-data folder. A Keychain prompt may appear here or at start; allow it only under the rule in step 4.
2. Quit and launch again. Expected: no question and no Keychain prompt; `confirmations.checked` reads `confirmed` for each record, and there is no `confirmation_key.` line.
3. A forged record is refused. Quit binnacle. Change the `CLAUDE_CODE_PLUGIN_DIRS` value in `~/.claude/settings.json` to another folder, and in `state.json` set `confirmedPluginDirs` to the same new folder, leaving `confirmedPluginDirsMac` as it is. Launch. Expected: `pluginDirs` reads `refused` in `confirmations.checked` (`unsigned` if you had never confirmed a plugin dirs value, because there was no MAC to copy), and a new session is refused until you confirm the new value in the owner window. Answer `Not now`, then put both files back as they were.
4. The Keychain prompt you may meet. The expected wording, not yet seen with this build, is "binnacle wants to use your confidential information stored in "binnacle Safe Storage" in your keychain." with a password field and the buttons Always Allow, Deny and Allow. The prompt shows only an app name, and an agent can build its own bundle called binnacle, so the wording proves nothing. Allow only when you started binnacle yourself a moment ago and it is the app in front, or you have just pressed its confirm button. Deny every other prompt, above all one that appears while an agent session runs unattended or while you were doing something else. Denying is always safe: binnacle only asks for its confirmations again.
5. After an in-app update. An update gives the ad-hoc signed app a new code identity, so macOS may show the prompt from step 4 on the first launch of the new version.
   - Allow or Always Allow: expected no confirmation question, and `confirmed` for each record.
   - Deny: expected binnacle still starts, asks again for each confirmation, and logs `confirmation_key.unusable` with a cause (`unavailable` or `undecryptable`). If the cause is `undecryptable`, your next confirmation writes a new `confirmation-key.bin`. macOS may then prompt a second time; that is the most expected for one launch.
   - No answer: after a minute binnacle goes on starting with `cause: "timed_out"` and asks again. Answer or dismiss the prompt afterwards.
   - Launch once more and report whether the questions and prompts stop.
6. The Keychain item and its access list. This needs Keychain Access (Finder, Go to Folder, `/System/Library/CoreServices/Applications/`). Do not press "Show password" on any binnacle item, and do not run `security` on it.
   - First see, with a throwaway item, what any process of yours can do. In Terminal.app:
     ```bash
     security add-generic-password -s "binnacle-throwaway Safe Storage" -a "binnacle-throwaway" -w "throwaway-password" -A
     security find-generic-password -s "binnacle-throwaway Safe Storage" -w
     security delete-generic-password -s "binnacle-throwaway Safe Storage"
     ```
     The second line printing `throwaway-password` with no prompt shows that a process running as you can make an item named like an app's, know its password, and let every app read it (`-A`). The third line removes it; search Keychain Access for `binnacle-throwaway` to see it is gone.
   - Then look at the real item, read-only. In Keychain Access, choose the login keychain and search for `Safe Storage`. Open `binnacle Safe Storage` (if it has another name, note it). On Attributes, note the account and the Created and Modified dates. On Access Control, note whether "Allow all applications to access this item" is selected, and every app in the list below it.
   - Look three times: before your first confirmation in step 1, after it, and after an in-app update (step 5).
   - Expected: "Allow all applications" is not selected; the list holds only binnacle (after an update it may show binnacle twice or ask again); the Created date is not before you first installed binnacle; the Modified date changes only on a launch where you allowed a binnacle prompt. Anything else, such as `security` or another app in the list, "Allow all applications" selected, or a Created date before binnacle was installed, means another process may know the key: stop using the confirmations and report it.
7. Code point line. With a Korean folder in the path of a pinned credential helper, or Hangul in its value, change the value so binnacle asks. Expected under the file row and under the value box: a muted line such as `outside printable ASCII: 한 U+D55C, 글 U+AE00`. Check it in light and dark, and that the buttons stay in view. A value of plain ASCII has no such line.

Report the `confirmations.checked` and `confirmation_key.` lines of each launch, every prompt with its text, how many prompts each launch showed, and what step 6 found each time.

## Cost and care

- Every chat prompt is a paid turn. Use one short prompt per run and count them in the report.
- Use a scratch project folder, deny any tool permission card, and never run a command the approval queue shows.
- With `permissions.denyInsteadOfPrompting` set in the user settings, claude offers no question card here. To see one, use the smoke package's `s15-questions` step instead of this pass (DESIGN, "Permission prompts switched off"): it leaves user settings and with them keel's user-level hooks out, so it runs only against a repo whose folder and git directory are both under the temp folder or `/private/tmp`, and it spends about six paid turns.
- Quit with `Browser.close`, then check that no `binnacle` or session `claude` process is left.
