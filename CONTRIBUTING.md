# Contributing to Agent Office

Thank you for helping. You don't have to write code: a clear bug report or a test on Windows helps just as much.

## Ways to help

- **Report a bug.** Check the [open issues](https://github.com/hasnaat-iftikhar/agent-office/issues) first. Include your system, the Agent Office version, your Claude Code version (`claude --version`), what you did, what you expected and what happened. Remove private names from screenshots, and never paste your hooks, because they contain a private key.
- **Suggest an idea.** Open an issue and describe the problem before the solution.
- **Send a change.** Small fixes can go straight to a pull request. For anything bigger, open an issue first, so you don't build something we can't merge.

Found a security problem? Don't open a public issue. Use **Security > Report a vulnerability** on GitHub.

## What we say no to

These keep the app honest and safe:

1. **It only watches.** No approving permissions, sending prompts or assigning work.
2. **It only shows real events.** If Claude Code didn't report it, the office doesn't act it out.
3. **Nothing leaves the computer.** No analytics, accounts or network calls.
4. **Private text stays out.** Prompts, commands, code and tool results are dropped in Rust.

## Run it on your computer

You need [Node.js](https://nodejs.org) 24, [pnpm](https://pnpm.io/installation), [Rust](https://rustup.rs) and the [Tauri requirements](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/hasnaat-iftikhar/agent-office.git
cd agent-office
pnpm install
```

| Command | What it does |
| --- | --- |
| `pnpm dev` | Runs the interface in a browser. You don't need Claude Code or Rust for this. |
| `pnpm tauri dev` | Runs the desktop app. Quit the installed one first, because both use the same port. |
| `pnpm test` | Runs the tests |
| `pnpm typecheck` | Checks the types |
| `pnpm tauri build` | Builds an installer |

With `pnpm dev` running, these pages play made-up conversations:

- `http://localhost:1420/?demo` is the demo from the README. Add `&skip=18` to jump to second 18.
- `http://localhost:1420/?crowd` has 100 agents in 10 projects. Add `&seed=2` for a different crowd.

## How it works

```
Claude Code ──hooks──▶ Rust ──signals──▶ World ──views──▶ Interface
```

| Folder | What's in it |
| --- | --- |
| `src-tauri/src` | Receives hooks, removes private text and controls the window |
| `src/core` | Turns signals into projects, conversations and agents. No drawing here. |
| `src/ui` | Draws the rooms with PixiJS, and everything around them with plain DOM |
| `src/sim` | The made-up conversations for development and tests |

Hook events can arrive late, out of order or not at all. Code in `src/core` has to cope with that.

## Pull requests

1. Fork the repository and make a branch from `main`.
2. Change one thing per pull request, and keep the diff small.
3. Follow the style of the code around you. TypeScript is strict. Write a comment only when the code can't explain itself.
4. Add a test in `src/core/core.test.ts` when you change how events are read.
5. Ask before you add a dependency.
6. Run `pnpm typecheck` and `pnpm test`. If you changed Rust, also run `cargo check` in `src-tauri`.
7. Say what changed and why, and how you tested it. Add a screenshot or recording if it's visible.

AI tools are fine. You're responsible for the change, so read it, understand it and test it before you send it.

For new art, match the pixel size, colors and light of the files in `src/ui/art`, and only send work you have the right to share under the MIT License.

Be kind and assume good intent. By contributing, you agree that your work is shared under the [MIT License](LICENSE).
