# Agent Office

A small desktop window that shows your Claude Code agents as pixel characters at work. Each project is an office, each conversation is a room, and each helper gets a desk. It only shows what happens. It never approves a permission or gives an agent work.

For macOS and Windows. Free and open source under the MIT license.

## Install

Download the latest version from [Releases](https://github.com/hasnaat-iftikhar/agent-office/releases).

The app isn't signed with a paid Apple or Microsoft certificate, so your computer warns you the first time you open it. You only need to allow it once per version.

### macOS

1. Open the `.dmg` file and drag Agent Office to Applications.
2. Open Agent Office. macOS says "Agent Office Not Opened". Click **Done**, not Move to Trash.
3. Open **System Settings > Privacy & Security** and scroll down to Security.
4. Next to the message about Agent Office, click **Open Anyway** and confirm.

### Windows

1. Run the `.exe` installer.
2. If Windows says "Windows protected your PC", click **More info**, then **Run anyway**.

## Connect Claude Code

1. In Agent Office, click **Connect Claude Code**, then **Copy hooks**.
2. Make a copy of `~/.claude/settings.json` if you have one.
3. Add the hooks to that file, next to any hooks you already have.
4. Start a Claude Code conversation. Your office opens by itself.

To disconnect, remove those hooks from the file.

## Privacy

Claude Code sends events to the app on your own computer only. The app keeps task names, to-do items, file names and short report lines in memory, and throws away prompts, commands and code. Turn on **Private names** in the menu bar or tray menu to hide names.

## Build it yourself

You need Node.js, pnpm, Rust and the [Tauri requirements](https://tauri.app/start/prerequisites/) for your system.

```sh
pnpm install
pnpm tauri build
```
