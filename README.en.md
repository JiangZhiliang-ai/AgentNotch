![AgentNotch](assets/hero.png)

# AgentNotch

[中文](README.md) · English

**Which AI task is waiting for you?**

You're writing a proposal. Codex has finished a checklist, but Claude needs your approval to continue. Set both apps to alert you only when action is needed. The checklist stays in your inbox, and the notch on your Mac draws your attention when a task needs confirmation or fails.

Press **⌘ ⇧ Space** to open the workbench. Retrieve a screenshot from clipboard history, copy a saved prompt, or rearrange and resize the cards to keep your favorite tools together.

**[Download for Mac (Apple silicon)](https://github.com/JiangZhiliang-ai/AgentNotch/releases/download/v1.0.0/AgentNotch-1.0.0-arm64.zip)**　[Install](#install) · [Features](#features) · [Privacy](docs/PRIVACY.md) · [Releases](https://github.com/JiangZhiliang-ai/AgentNotch/releases)

![Home, todos, clipboard, notes, prompts and settings](assets/demo.gif)

[Try the notch demo (Chinese)](https://jiangzhiliang-ai.github.io/scenes/desk.html) · [Watch the 69-second video](assets/demo.mp4)　The demo and screenshots use sample data.

## Install

For Apple-silicon Macs (M1 and later) on macOS 13 or newer. On an Intel Mac, [run from source](#run-from-source).

1. Download and unzip **[AgentNotch-1.0.0-arm64.zip](https://github.com/JiangZhiliang-ai/AgentNotch/releases/download/v1.0.0/AgentNotch-1.0.0-arm64.zip)**.
2. Drag AgentNotch into Applications.
3. First launch: right-click AgentNotch in Finder → Open → Open.

The build is ad-hoc signed and **not notarized**, so macOS warns about an unidentified developer. If it is still blocked after right-click → Open, run this once and open the app again:

```sh
xattr -dr com.apple.quarantine /Applications/AgentNotch.app
```

Press **⌘ ⇧ Space** to open or close the workbench, **Esc** to close.

## Features

| Goal | How |
| --- | --- |
| Know when parallel AI tasks finish | Notch alerts; hover the top-center of the screen for the latest 20. Choose all / fewer / needs-action-only / inbox-only / ignore per app in Settings → Notifications (Orca defaults to fewer, others to all). |
| Check quota | Codex, DeepSeek, Antigravity, Gemini and Grok Bot on the home page. Some readings need a local login or an installed CodexBar. |
| Arrange the home page | "Layout" lets you drag and resize cards and save presets. |
| Todos | Folders, deadlines, color by urgency, countdown near the due time. |
| Clipboard history | Text and screenshots with time and source. Regular items are kept 14 days by default; favorites and links do not expire by age but can be removed when storage or item limits are reached. |
| Notes and prompts | Notes accept images; prompts are categorized, searchable, one-click copy. |
| Recording | Stored locally. Online transcription is opt-in. |

## Screenshots

| Todos | Clipboard |
| --- | --- |
| ![Todos](assets/screens/todo.png) | ![Clipboard](assets/screens/clip.png) |

Screenshots use sample data.

## Privacy

Todos, notes, clipboard history, recordings and main settings live under `~/Library/Application Support/AgentNotch/`; the app ships with no personal data. Error logs may be written to the system temp folder, and if you migrate external notification bindings, backups are left in those tools\' config folders.

- **Clipboard monitoring is on by default** and may capture sensitive copies. Turn it (or source tracking) off in Settings.
- **Quota refresh is on by default and uses the network**: at launch and every 45 seconds it reads login credentials already on your Mac (for example Codex\'s login file) and queries each platform\'s official API. Turn auto-refresh off in Settings if you do not want this.
- **Other online features are off by default** and send data only after you enable them: Alibaba Bailian transcription (sends audio) and DeepSeek smart organizing (sends selected notes, transcripts or URLs; may cost money). Their keys are kept in the system-backed encrypted store.
- The notification endpoint listens on localhost only (port 43821, override with `AGENTNOTCH_PORT`).
- "Hide the workbench while sharing the screen" is **off by default**; when on, some sharing tools can still capture the window.

See [docs/PRIVACY.md](docs/PRIVACY.md).

## Run from source

Requires macOS, Node.js ≥ 22.12, npm, Python 3 and Xcode command line tools.

```sh
npm ci --include=dev
npm run check
npm test
npm start
```

Packaging notes are in [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## Credits and license

Built on Electron. Third-party open-source components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). [MIT License](LICENSE).
