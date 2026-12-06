<p align="center"><img src="plugins/status-colors/.claude-plugin/icon.png" width="160" alt="Status Colors"></p>

<h1 align="center">Status Colors</h1>

<p align="center"><b>See at a glance which of your Claude Code sessions needs you.</b><br>
A colour-coded status strip for every session: working, ready, asking a question, waiting, blocked, or holding something for you to test.</p>

## Install

**Claude Code desktop app:** typed `/plugin` commands don't run there. Instead:

1. Click **+** next to the prompt box, then **Plugins**.
2. Choose **Add marketplace** and enter `Jevzza/status-colors`.
3. Choose **Add plugin** and pick **status-colors**.

**Terminal or VS Code:** type these two lines into Claude Code, one at a time, the same way you type any message:

```
/plugin marketplace add Jevzza/status-colors
```

```
/plugin install status-colors@status-colors
```

When it asks for a scope, pick **user** so the strip shows in every session and every folder, the desktop app's included. Then restart Claude Code, or type `/reload-plugins`. A **Status** strip appears in the session. That's it.

> Works in the Claude Code terminal, the desktop app and the VS Code extension. Needs a Claude Code version with plugin hooks modules.

## What it looks like

<p align="center"><img src="assets/states.gif" alt="Every status strip: Working, Ready, Question, Ready for User Testing, Review, Waiting, Waiting on Session, Blocked, Usage Limit Reached, Error, Inactive"></p>

## What the colours mean

| Strip | Colour | Means |
|---|---|---|
| **Working** | grey | Claude is busy. |
| **Ready** | green | Claude finished and the reply is waiting for you. |
| **Question** | amber | Claude asked you something, or a permission prompt is open. |
| **Ready for User Testing** | magenta | Claude left something for you to try by hand: an app, a build, a fix to check. |
| **Review** | cyan | A program Claude launched is still running for you to look at. |
| **Waiting** | purple | A build, test or background agent is still running. |
| **Waiting on Session** | orange | Claude handed work to another Claude session and is waiting for its reply. |
| **Blocked** | red | Claude cannot go on until you act outside the chat, for example after a refused permission. |
| **Usage Limit Reached** | red | The turn stopped because the account hit its usage limit. |
| **Error** | red | The turn ended on an error. |
| **Inactive** | dull blue | Nothing needs you. |

Rules worth knowing:

- A question always wins over "Ready for User Testing".
- Green, cyan and magenta pulse for two minutes when they first appear. Press the ✓ beside the strip to mark them seen; the strip goes to Inactive.
- A Ready that nobody touches for an hour turns Inactive by itself.
- A turn that ends with `git push` goes straight to Inactive, since there is nothing left to read.
- A turn started by another session's message keeps an Inactive session Inactive, unless it brings a question, something to test, or an error.

## How it decides

The plugin only watches what happens in the session. It changes nothing, collects nothing and sends nothing anywhere.

- **Ready for User Testing:** the final reply says it left something for you ("left open for you", "for you to try", "ready to test", and similar). The same words in quotes or code don't count, so a reply that only talks about the phrases leaves the strip alone.
- **Waiting:** the turn ended with a build, compile check, test run, subagent or workflow still running in the background.
- **Review:** the turn ended with a launched program still running that is not a build: a Windows `.exe`, a macOS `.app` opened with `open`, or a Linux AppImage.
- **Waiting on Session:** the turn sent a message to another session, and no reply has arrived yet. A message containing "no reply needed" waits on nothing.
- **Blocked:** a tool call was refused by the permission check this turn, or the reply says the work cannot go on without you.

## Update or remove

Update to the newest version, then restart Claude Code:

```
/plugin marketplace update status-colors
```

```
/plugin update status-colors@status-colors
```

Remove it:

```
/plugin uninstall status-colors@status-colors
```

## License

MIT. See [LICENSE](LICENSE).
