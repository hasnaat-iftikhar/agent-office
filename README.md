<div align="center">

# Agent Office

**A free desktop app that shows your Claude Code agents and subagents at work, in a tiny pixel office.**

[![Latest release](https://img.shields.io/github/v/release/hasnaat-iftikhar/agent-office?label=release&color=3d63c9)](https://github.com/hasnaat-iftikhar/agent-office/releases/latest)
[![MIT License](https://img.shields.io/badge/license-MIT-30a46c)](LICENSE)
![macOS and Windows](https://img.shields.io/badge/macOS%20%7C%20Windows-282a30)

[Install](#install) · [Connect Claude Code](#connect-claude-code) · [Problems and fixes](#problems-and-fixes) · [Contribute](CONTRIBUTING.md)

![Agent Office: Claude Code agents at their desks in a pixel office](docs/images/banner.png)

</div>

## What is Agent Office?

Agent Office is an open-source monitor for [Claude Code](https://code.claude.com/docs) on macOS and Windows. When Claude Code starts subagents, and those start subagents of their own, it's hard to tell who is busy, who is finished and who is waiting for you. Agent Office gives each one a desk, so you can see it at a glance.

- **Every project is an office.** Open one to see its conversations, then its agents.
- **Everything is real.** An agent looks busy because Claude Code said it's running a tool.
- **It tells you when you're needed.** An agent waiting for permission raises a hand, and one click takes you to it, however deep it is.
- **It stays out of the way.** Shrink it to a small strip that floats above your other windows.
- **It only watches.** It never approves a permission, sends a prompt or touches your code.
- **It stays on your computer.** No account, no server and no tracking.

## A look inside

![Agent Office, a Claude Code agent monitor: a building with three projects, a team of agents at work, one agent's to-do list, and an agent raising a hand for permission](docs/images/demo.gif)

| The building: one window per project | A conversation: the main agent and its team |
| :---: | :---: |
| ![Three projects side by side, one of them with a raised hand](docs/images/building.png) | ![A main agent, three explorers at a shared desk, a worker, and a reviewer with a team of two](docs/images/conversation.png) |
| **To-do list: pinned to the board** | **Needs you: a raised hand and a yellow screen** |
| ![An agent's to-do list with two of four items done](docs/images/todo.png) | ![An agent waiting for permission to run a command](docs/images/needs-you.png) |

The strip, for when you want to get on with your own work:

<img src="docs/images/strip.png" width="280" alt="A small strip that counts who needs you, who is working and who is finished">

### What things mean

| You see | It means |
| --- | --- |
| Notes on the board | The agent's to-do list. Green is done, blue is in progress and yellow is next. |
| Screen on the wall | The tools running right now. A split screen means several at once. |
| Books on the desk | Files the agent has read or changed. |
| Two or three people at one desk | Agents of the same type working in parallel. |
| "team 2" | This agent started two helpers of its own. Open it to see them. |
| Raised hand, yellow light | It needs you. Answer in Claude Code. |
| Green light and tick | It's finished. |

## Install

You need [Claude Code](https://code.claude.com/docs) in the terminal, an editor or the Claude desktop app.

Download the installer from **[Releases](https://github.com/hasnaat-iftikhar/agent-office/releases/latest)**. It's under **Assets**:

| Your computer | File |
| --- | --- |
| Mac, Apple silicon or Intel | The one that ends in `universal.dmg` |
| Windows, 64-bit | The one that ends in `x64-setup.exe` |

> [!IMPORTANT]
> Agent Office is a free project without a paid Apple or Microsoft certificate, so your computer warns you the first time you open it. The steps below show how to allow it. Only do this for a file you downloaded from this repository. If you'd rather not, [build it yourself](CONTRIBUTING.md#run-it-on-your-computer).

### macOS

1. Open the `.dmg` file and drag **Agent Office** to **Applications**.
2. Open **Agent Office** from Applications. macOS says **"Agent Office" Not Opened**. This is expected.
3. Click **Done**. Don't click **Move to Trash** (or **Move to Bin**), because that deletes the app.
4. Open the **Apple menu > System Settings > Privacy & Security**.
5. Scroll down to **Security**. Next to the message about Agent Office, click **Open Anyway**.
6. Confirm, and enter your Mac password if it asks.

The office opens with a short demo and helps you connect Claude Code. From now on it opens like any other app, though macOS may ask again after an update.

### Windows

> [!NOTE]
> The Windows installer builds, but nobody has tested it on a real PC yet. If you try it, please [tell us how it went](https://github.com/hasnaat-iftikhar/agent-office/issues).

1. Open the `.exe` installer.
2. If you see **Windows protected your PC**, click **More info**, then **Run anyway**.
3. Follow the installer, then open **Agent Office** from the Start menu.

## Connect Claude Code

Claude Code has [hooks](https://code.claude.com/docs/en/hooks): it can tell another program when something happens. You connect Agent Office once, for all your projects.

1. In Agent Office, click **Connect Claude Code**, then **Copy hooks**. You can always find them again under **Set up hooks** in the menu bar or tray menu.
2. Open your Claude Code settings file, or create it if it doesn't exist:

   | System | File |
   | --- | --- |
   | macOS | `~/.claude/settings.json` |
   | Windows | `%USERPROFILE%\.claude\settings.json` |

3. Save a copy of the file, so you can go back.
4. Add the hooks:
   - **If the file is empty or new**, paste everything you copied.
   - **If it has other settings but no `"hooks"`**, copy the `"hooks": { … }` part and add it next to them, with a comma in between.
   - **If it already has `"hooks"`**, add each event to the ones you have. When an event is in both, keep your entry and add ours to the same list:

     ```jsonc
     "Stop": [
       { "hooks": [{ "type": "command", "command": "your-own-hook" }] },
       { "hooks": [{ "type": "http", "url": "http://127.0.0.1:47831/hook", … }] }
     ]
     ```

5. Start a Claude Code conversation and send a message. Your office opens by itself.

The hooks contain a private key made for your computer. Keep them in your own settings file, not in a project's `.claude` folder that you share or commit.

## Use it

| To do this | Do this |
| --- | --- |
| Go into an office, conversation or desk | Click its window, or use the arrow keys and **Enter** |
| Go back | **Esc**, or click a name at the top |
| See an agent's to-do list, work, files or status | Click the object in the room, or the buttons below it |
| Go to whoever needs you | Click **needs you** |
| Hide the app | Red button, or **Cmd+W** on macOS. Open the app again to bring it back |
| Shrink it to the strip | Yellow button |
| Make it bigger, or put it back | Green button |
| Switch between strip and office from anywhere | **Cmd+Option+O** on macOS, **Ctrl+Alt+O** on Windows |
| Turn off a project's notifications | **Mute** in its office |
| Hide a project | **Hide** in its office. **1 hidden** in the building brings it back |
| Quit | Agent Office icon in the menu bar or tray, then **Quit** |

## Problems and fixes

### macOS

<details>
<summary><b>"Agent Office" Not Opened</b></summary>

This is the expected first-time warning. Click **Done**, then go to **System Settings > Privacy & Security**, scroll down to **Security** and click **Open Anyway**. Apple explains it in [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/mh40616/mac).
</details>

<details>
<summary><b>There is no Open Anyway button</b></summary>

The button only shows for about an hour after you try to open the app. Open Agent Office again, click **Done**, and go straight back to **Privacy & Security**. On a work or school Mac, your administrator may have turned the button off.
</details>

<details>
<summary><b>macOS says the app is damaged</b></summary>

The download is probably incomplete. Delete the app and the `.dmg`, then download it again from [Releases](https://github.com/hasnaat-iftikhar/agent-office/releases/latest). If it happens again, please [open an issue](https://github.com/hasnaat-iftikhar/agent-office/issues).
</details>

<details>
<summary><b>The app is gone from Applications, or I clicked Move to Trash</b></summary>

Drag Agent Office out of the Trash and back to **Applications**, or install it again from the `.dmg`.
</details>

### Windows

<details>
<summary><b>Windows protected your PC</b></summary>

Click **More info**, then **Run anyway**. If there is no **Run anyway**, your organization may have blocked it.
</details>

<details>
<summary><b>Smart App Control blocked the app</b></summary>

Smart App Control has [no way to allow a single app](https://support.microsoft.com/windows/smart-app-control-faq-285ea03d-fa88-4d56-882e-6698afdb7003). You would have to turn it off for the whole computer, and we don't recommend that just for Agent Office.
</details>

<details>
<summary><b>I use Claude Code inside WSL</b></summary>

This setup isn't tested. `127.0.0.1` inside WSL can mean the Linux side, so the events may not reach the Windows app.
</details>

### Both

<details>
<summary><b>The office stays empty</b></summary>

1. Send a message in Claude Code. A new conversation shows up a few seconds after its first message.
2. Type `/hooks` in Claude Code in a terminal. You should see entries for `127.0.0.1:47831`. If not, the hooks aren't in the right file, or the file has a mistake such as a missing comma.
3. Look for `"disableAllHooks": true` in your settings, and remove it if it's there.
4. Start a new Claude Code conversation.
5. In the building, look for a **hidden** button. You may have hidden the project.

Claude Code has to run on the same computer. Cloud and SSH conversations can't reach the app.
</details>

<details>
<summary><b>"Agent Office cannot hear Claude Code"</b></summary>

Another program is using port 47831. Quit it, then open Agent Office again. To find it, run:

```sh
# macOS
lsof -nP -iTCP:47831 -sTCP:LISTEN

# Windows
netstat -ano | findstr 47831
```
</details>

<details>
<summary><b>The window disappeared</b></summary>

Open Agent Office again, or click its icon in the menu bar or tray and choose **Show or hide**.
</details>

<details>
<summary><b>The to-do board is empty</b></summary>

Not every agent makes a to-do list. Agent Office also only sees changes made while it's running, so open it before you start.
</details>

<details>
<summary><b>I want to remove it</b></summary>

1. Remove the entries with `127.0.0.1:47831` from your Claude Code settings file, or put back the copy you saved.
2. Quit Agent Office from the menu bar or tray.
3. On macOS, move it to the Trash. On Windows, uninstall it in **Settings > Apps**.
</details>

Something else? [Open an issue](https://github.com/hasnaat-iftikhar/agent-office/issues) with your system, your Claude Code version (`claude --version`) and what you saw.

## Privacy

Claude Code sends its events to Agent Office at `127.0.0.1`, which is your own computer. Agent Office doesn't connect to the internet. It also runs `claude agents --json` now and then to check which conversations are still open.

- **It keeps in memory:** project and conversation names, task names, to-do items, file names, tool names, and the first line of messages and reports between agents. They're gone when you quit.
- **It saves:** your settings, the hooks' private key, and the names and folders of projects you pin or hide.
- **It throws away:** your prompts, commands, code and tool results.

Sharing your screen? Turn on **Private names** in the menu bar or tray menu.

## Contribute

Bug reports, ideas and pull requests are welcome, and trying it on Windows is the most useful thing you can do right now. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Who made this

I'm [Hasnaat Iftikhar](https://github.com/hasnaat-iftikhar), a software engineer in Lahore, Pakistan. I designed Agent Office and built it with Claude Code. If it saves you time, a star helps other people find it.

**Want something like this built?** I take on freelance work: React and TypeScript frontends, desktop apps, and AI features for SaaS products. See [my work](https://hasnaat.work) or message me on [LinkedIn](https://www.linkedin.com/in/hasnaat-iftikhar).

## License

The code is under the [MIT License](LICENSE). The font is [Jersey 15](https://github.com/scfried/soft-type-jersey), under the SIL Open Font License. The pixel art was generated with ChatGPT and edited for this app.

Agent Office is an independent project. It isn't made or endorsed by Anthropic. Claude is a trademark of Anthropic.
