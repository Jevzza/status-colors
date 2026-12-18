<p align="center"><img src="plugins/status-colors/.claude-plugin/icon.png" width="160" alt="Status Colors"></p>

<h1 align="center">Status Colors</h1>

<p align="center"><b>See at a glance which of your Claude Code sessions needs you.</b><br>
A colour-coded status strip for every session: working, ready, asking a question, waiting, blocked, or holding something for you to test.</p>

<p align="center"><img src="assets/banner.png" alt="Five Claude Code sessions side by side, each with its Status strip: Ready, Inactive, Waiting, Working and Blocked"></p>

## Install

Pick the one you use. Install once per computer: it then shows in the desktop app, VS Code and the terminal alike.

### Claude Code desktop app

The desktop app's **+** menu doesn't add plugins from GitHub, so install it from a terminal; the desktop app picks it up from there.

1. Open a terminal: on Windows, **PowerShell** or **Command Prompt**; on a Mac, **Terminal**.
2. Paste this line and press Enter:
   ```
   claude plugin install status-colors --marketplace Jevzza/status-colors
   ```
   It answers `Installed plugin: status-colors@status-colors (scope: user)`.
3. In the desktop app, start a new **Code** session, or type `/reload-plugins` in one that is already open. The **Status** strip appears just above the message box once you send a message.

Already installed? Get a newer version the same way: see [Update or remove](#update-or-remove).

### VS Code

1. Open VS Code's terminal: **Terminal** menu, then **New Terminal**.
2. Paste this line and press Enter:
   ```
   claude plugin install status-colors --marketplace Jevzza/status-colors
   ```
3. In the Claude Code panel, type `/reload-plugins`, or open a new chat. The **Status** strip appears.

### Terminal

1. In a terminal, outside any Claude Code chat, run:
   ```
   claude plugin install status-colors --marketplace Jevzza/status-colors
   ```
2. Start `claude` as usual. The **Status** strip appears.

Already inside a Claude Code chat in the terminal? Type this instead, then `/reload-plugins`:
```
/plugin install status-colors --marketplace Jevzza/status-colors
```

> Needs a recent Claude Code: one that supports plugins with hooks modules.

## What it looks like

<p align="center"><img src="assets/status-strips.gif" alt="Every status strip: Working, Ready, Question, Ready for User Testing, Review, Waiting on Build, Waiting on Tests, Waiting on Agent, Waiting on Background Task, Waiting on Session, Waiting on Schedule with its countdown, Blocked, Usage Limit Reached, Error, Inactive"></p>

## What the colours mean

| Strip | Colour | Means |
|---|---|---|
| **Working** | grey | Claude is busy. |
| **Ready** | green | Claude finished and the reply is waiting for you. |
| **Question** | amber | Claude asked you something, or a permission prompt is open. |
| **Ready for User Testing** | magenta | Claude left something for you to try by hand: an app, a build, a fix to check. |
| **Review** | cyan | A program Claude launched is still running for you to look at. |
| **Waiting on Build** / **Tests** / **Agent** / **Background Task** | purple | Something Claude started is still running; the strip says which kind, and names the job on a second line. |
| **Waiting on Session** | orange | Claude handed work to another Claude session and is waiting for its reply. |
| **Waiting on Schedule** | brass | Nothing is running; the session comes back by itself at its next scheduled run. A countdown to it sits at the right-hand end. |
| **Blocked** | red | Claude cannot go on until you act outside the chat, for example a permission it needs or a sign-in. |
| **Usage Limit Reached** | red | The turn stopped because the account hit its usage limit. |
| **Error** | red | The turn ended on an error. |
| **Inactive** | dull blue | Nothing needs you. |

Rules worth knowing:

- A question always wins over "Blocked", "Ready for User Testing" and "Waiting on Session". A reply counts as a question when its last paragraph asks something.
- Green, cyan and magenta pulse for two minutes when they first appear. Click the strip to mark them seen (in VS Code, the ✓ beside it); it goes to Inactive.
- While Working or Waiting on anything in the background, a few stripes glow and fade slowly at random, so the strip looks alive without catching your eye.
- A Ready that nobody touches for an hour turns Inactive by itself.
- A turn that pushed with `git push` goes straight to Inactive, since there is nothing left to read. A push that was refused or failed does not: it stays Ready, so you see it.
- A turn started by another session's message keeps an Inactive session Inactive, unless it brings a question, something to test, an error, or leaves an agent, build or other job running, or a scheduled run to come (then it shows Waiting on …).

## How it decides

The plugin only watches what happens in the session. It changes nothing, collects nothing and sends nothing anywhere. On Windows it runs one read-only PowerShell query, `Get-ScheduledTask`, to ask when a scheduled task the session created next runs.

- **Ready for User Testing:** the final reply says it left something for you ("left open for you", "for you to try", "ready to test", and similar). The same words in quotes or code don't count, so a reply that only talks about the phrases leaves the strip alone.
- **Waiting on Build / Tests / Agent / Background Task:** the turn ended with something still running in the background. A compile or build is a Build; a test run is Tests, even when a build script runs it; a helper agent or workflow is an Agent; anything else, such as a training run, a render or a log watch, is a Background Task. With several running, the strip names the first in that order. Under the word, past a bar, it names that job: its description when that is 16 letters or fewer, otherwise what is being run (such as `build_shell.py`), with "+2" when two more are running. Each session is asked, in one short line, to keep those descriptions that short. A job is judged by its command first, and by its description only when the command says nothing. Words count whole, so `build_shell.py` and `npm run build` are a Build while `git checkout`, a checksum or a "constraint" are not; a `git` command never counts; a dev server or log tail left running (`npm run dev`, `tail -f`) is never waited on, whatever its description says.
- **Waiting on Schedule:** the turn ended with a scheduled run still to come: a `/loop`, a timed wake-up or a scheduled task in this session, or a Windows scheduled task the session created (`schtasks /create`, `Register-ScheduledTask`), whose next run time is asked of Windows. The countdown runs to the soonest one, in minutes and seconds (`12:04`), with hours from an hour up (`1:12:04`). A build, test run or agent still running outranks it and shows instead; a watcher or other background job does not. Once a Windows task has run, the countdown moves to its next run, or the strip goes Inactive when there is none. If Windows does not answer, the task is still waited on, without a countdown. A schedule whose time can't be read is waited on the same way.
- **Review:** the turn ended with a launched program still running that is not a build: a Windows `.exe`, a macOS `.app` opened with `open`, or a Linux AppImage.
- **Waiting on Session:** the turn asked another session something (a question, or a request to reply or let it know), and that session has not replied yet. A message that only hands over a job, or says "no reply needed", waits on nothing. It stops waiting when that session replies, when you type in the chat, or after 30 minutes.
- **Blocked:** the reply says the work cannot go on without you ("I'm blocked on", "can't continue until", "needs you to sign in", and similar), and does not end in a question. Something that was blocked and got past does not count, nor does a refused tool call alone: a session that found another way and finished is not stuck.

## Update or remove

On any platform, run these in a terminal, then start a new session or type `/reload-plugins` in an open one.

Update to the newest version:
```
claude plugin marketplace update status-colors
```
```
claude plugin update status-colors@status-colors
```

Remove it:
```
claude plugin uninstall status-colors@status-colors
```

## License

MIT. See [LICENSE](LICENSE).
