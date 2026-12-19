import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Status } from '../types'

const status = atom({ plugin: 'status-colors', key: 'status' } as const, 'inactive', {
	shape: 'status-1',
})

// What the purple strip names it is waiting on: the first of these still running.
const WAITING_ON = ['Build', 'Tests', 'Agent', 'Background Task'] as const
type WaitingOn = (typeof WAITING_ON)[number]
const waitingOn = atom({ plugin: 'status-colors', key: 'waitingOn' } as const, 'Background Task' as WaitingOn, {
	shape: 'waiting-on-1',
})
// The job the purple strip counts, by its own description, shown at its right:
// so a strip left purple says what Claude Code still lists as running.
const waitingFor = atom({ plugin: 'status-colors', key: 'waitingFor' } as const, '', { shape: 'waiting-for-1' })

// When the next scheduled run is due (0: none, or its timing could not be read),
// and a counter bumped each second so the countdown redraws.
const nextRunAt = atom({ plugin: 'status-colors', key: 'nextRunAt' } as const, 0, { shape: 'next-run-at-1' })
const tick = atom({ plugin: 'status-colors', key: 'tick' } as const, 0, { shape: 'tick-1' })
const rippleAt = atom({ plugin: 'status-colors', key: 'rippleAt' } as const, 0, { shape: 'ripple-at-1' })
// Windows scheduled tasks this session created (schtasks /create,
// Register-ScheduledTask); Windows is asked when each next runs.
const windowsTasks = atom({ plugin: 'status-colors', key: 'windowsTasks' } as const, [] as readonly string[], {
	shape: 'windows-tasks-1',
})

type Look = { color: string; label: string; wordColor?: string }

const LOOK: Record<Status, Look> = {
	working: { color: '#404040', label: 'Working' },
	error: { color: '#ef4937', label: 'Error' },
	// An error that is the account's usage limit: the same red, saying why.
	usage: { color: '#ef4937', label: 'Usage Limit Reached' },
	// Nothing moves until you act outside the chat: a permission was refused,
	// a sign-in is needed. The error's red.
	blocked: { color: '#ef4937', label: 'Blocked' },
	ready: { color: '#8faf20', label: 'Ready' },
	question: { color: '#e5af0f', label: 'Question' },
	// A build, test, agent or other job still running in the background; the
	// label names which (see WAITING_ON).
	waiting: { color: '#a778d6', label: 'Waiting on Background Task' },
	// Work was handed to another Claude session and its reply has not come back.
	handover: { color: '#c2722e', label: 'Waiting on Session' },
	// Nothing runs; the session comes back by itself at its next scheduled run
	// (/loop, a timed wake-up, a scheduled task). A countdown sits at the right.
	scheduled: { color: '#b08a3e', label: 'Waiting on Schedule' },
	// A program was launched and left running for you to look at.
	review: { color: '#1ec8c8', label: 'Review' },
	// The reply hands you something to try by hand. Hot magenta, unlike every
	// other state.
	testing: { color: '#ff2d95', label: 'Ready for User Testing' },
	// A Ready you have dealt with: a dull blue, the word dim.
	inactive: { color: '#3d5a7a', label: 'Inactive', wordColor: '#808080' },
}

// Set when the turn pushed to a git remote; a finished push needs nothing read.
let didPush = false
const PUSH_COMMAND = /\bgit\s+push\b/
// What git prints when a push is refused or fails, even when a pipe hides its exit code.
const PUSH_FAILED = /\[(rejected|remote rejected)\]|\bfatal:|\berror: failed to push\b/i
const pushWentThrough = (ran: { deny?: string; isError?: boolean; text?: string }) =>
	ran.deny === undefined && ran.isError !== true && !PUSH_FAILED.test(ran.text ?? '')

// Set when the turn ends with a build, check or agent still running.
let isWaitingOnBackground = false

// Set when the turn ends with a scheduled run still to come.
let isWaitingOnSchedule = false

// One field of a cron schedule ("*", "*/5", "1-5", "0,30", "10-50/10") as the
// set of values it allows, from `low` to `high`; undefined if it can't be read.
const cronField = (field: string, low: number, high: number): Set<number> | undefined => {
	const allowed = new Set<number>()
	for (const part of field.split(',')) {
		const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
		if (match === null) return undefined
		const step = match[4] === undefined ? 1 : Number(match[4])
		const from = match[1] === '*' ? low : Number(match[2])
		const to = match[1] === '*' ? high : match[3] === undefined ? (match[4] === undefined ? from : high) : Number(match[3])
		if (step < 1 || from < low || to > high || from > to) return undefined
		for (let value = from; value <= to; value += step) allowed.add(value)
	}
	return allowed
}

// The first minute after `afterMs` that a five-field cron schedule ("30 14 * * 1-5")
// runs, in local time; undefined if it can't be read or nothing comes within a year.
const nextCronRun = (schedule: string, afterMs: number): number | undefined => {
	const [minuteField, hourField, dayField, monthField, weekdayField, ...extra] = schedule.trim().split(/\s+/)
	if (weekdayField === undefined || extra.length > 0) return undefined
	const minutes = cronField(minuteField ?? '', 0, 59)
	const hours = cronField(hourField ?? '', 0, 23)
	const days = cronField(dayField ?? '', 1, 31)
	const months = cronField(monthField ?? '', 1, 12)
	// Cron allows 7 for Sunday as well as 0, also inside a range ("5-7").
	const weekdaysWithSeven = cronField(weekdayField, 0, 7)
	const weekdays = weekdaysWithSeven && new Set([...weekdaysWithSeven].map((day) => day % 7))
	if (!minutes || !hours || !days || !months || !weekdays) return undefined
	// Cron's own rule: with both day of month and day of week limited, either may match.
	const dayIsAny = dayField === '*'
	const weekdayIsAny = weekdayField === '*'
	const at = new Date(afterMs)
	at.setSeconds(0, 0)
	at.setMinutes(at.getMinutes() + 1)
	for (let day = 0; day < 366; day++) {
		const dayMatches = dayIsAny || weekdayIsAny
			? days.has(at.getDate()) && weekdays.has(at.getDay())
			: days.has(at.getDate()) || weekdays.has(at.getDay())
		if (months.has(at.getMonth() + 1) && dayMatches) {
			for (let hour = at.getHours(); hour < 24; hour++) {
				if (!hours.has(hour)) continue
				const firstMinute = hour === at.getHours() ? at.getMinutes() : 0
				for (let minute = firstMinute; minute < 60; minute++) {
					if (minutes.has(minute)) {
						const run = new Date(at)
						run.setHours(hour, minute, 0, 0)
						return run.getTime()
					}
				}
			}
		}
		at.setDate(at.getDate() + 1)
		at.setHours(0, 0, 0, 0)
	}
	return undefined
}

// The names of the Windows scheduled tasks a shell command creates. Git Bash
// writes schtasks' switches with two slashes (//create //tn).
const createdWindowsTasks = (command: string): string[] => {
	const names: string[] = []
	const add = (pattern: RegExp) => {
		for (const match of command.matchAll(pattern)) {
			const name = match[1] ?? match[2] ?? match[3]
			if (name !== undefined && !name.startsWith('$')) names.push(name.split('\\').pop() ?? name)
		}
	}
	if (/\bschtasks(\.exe)?\b/i.test(command) && /\/{1,2}create\b/i.test(command)) {
		add(/\/{1,2}tn\s+(?:"([^"]+)"|'([^']+)'|([^\s"';]+))/gi)
	}
	if (/\bRegister-ScheduledTask\b/i.test(command)) {
		add(/-TaskName\s+(?:"([^"]+)"|'([^']+)'|([^\s"';]+))/gi)
	}
	return names
}

// When each named Windows scheduled task next runs, from Windows itself. A task
// that is gone, or has no run to come, is left out. Undefined when Windows could
// not be asked, which says nothing about the tasks.
const windowsNextRuns = async ($: EngineInterface, names: readonly string[]): Promise<Map<string, number> | undefined> => {
	const runs = new Map<string, number>()
	if (names.length === 0) return runs
	const quoted = names.map((name) => `'${name.replace(/'/g, "''")}'`).join(',')
	const script =
		`foreach ($n in @(${quoted})) { $t = Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue; ` +
		`if ($t) { $i = $t | Get-ScheduledTaskInfo; if ($i.NextRunTime) { $n + '|' + $i.NextRunTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss') + 'Z' } } }`
	try {
		const { stdout } = await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', script], { timeoutMs: 15000 })
		for (const line of stdout.split(/\r?\n/)) {
			const bar = line.lastIndexOf('|')
			if (bar < 0) continue
			const at = Date.parse(line.slice(bar + 1).trim())
			if (!Number.isNaN(at)) runs.set(line.slice(0, bar), at)
		}
	} catch {
		// Not Windows, or PowerShell would not answer in time.
		return undefined
	}
	return runs
}

// The soonest run to come of this session's Windows scheduled tasks; forgets
// the ones with none. 0 when Windows could not be asked: the tasks are kept and
// still waited on, with no time to count down to.
const nextWindowsRun = async ($: EngineInterface): Promise<number | undefined> => {
	const names = await read($, windowsTasks)
	if (names.length === 0) return undefined
	const now = await $.clock.now()
	const runs = await windowsNextRuns($, names)
	if (runs === undefined) return 0
	await update($, windowsTasks, () => names.filter((name) => runs.has(name)))
	const future = [...runs.values()].filter((at) => at > now)
	return future.length > 0 ? Math.min(...future) : undefined
}

// Set when the only thing running in the background is a watcher or other
// unnamed job and a scheduled run is to come: the schedule is what is shown.
let hidBackgroundTask = false

// Time left to the next run: "12:04", or "1:12:04" from an hour up.
const countdown = (msLeft: number) => {
	const seconds = Math.max(0, Math.ceil(msLeft / 1000))
	const hours = Math.floor(seconds / 3600)
	const minutes = Math.floor((seconds % 3600) / 60)
	const rest = String(seconds % 60).padStart(2, '0')
	return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

// Set when the turn ends with a program launched and left open to look at.
let isLeftForReview = false

// Set when another session's message wakes a session that was Inactive: the
// turn runs and ends without the strip leaving Inactive, unless it has news for
// you (a question, something to test, an error).
let isPeerTurnWhileInactive = false
const PEER_ORIGINS = ['peer', 'peer-send-message']

// A reply that hands you something to try or look at by hand. Counts even on a
// peer's turn: a session reporting a build left open is news for you.
const ASKS_FOR_TESTING =
	/\b(for you to (try|test|check|review|look|see)|left (it )?(open|running|up) for you|open for you|ready for (you|your|user) ?(to )?(test|try|review|check)|ready to test|give it a (try|test|go)|please (test|try|check)|try it (out|now)|hands-on test)/i

// A reply saying the work cannot go on without you. A refused tool call alone
// is not enough: a session that found another way and finished is not stuck.
const SAYS_BLOCKED =
	/\b((I'm|I am|I'm still|I am still|still|currently) blocked (on|by)|blocked until|(can't|cannot|can not) (continue|go on|proceed) (until|without)|needs? (you|your) to (sign in|log in|approve|allow|run|authori[sz]e)|was (denied|blocked) by the permission)/i

// Set when the turn died on the account's usage limit.
let hitUsageLimit = false
const USAGE_ERRORS = ['rate_limit', 'billing_error']

// Sessions messaged and not yet heard back from, each with when it was last
// messaged. Only a message that asks something or asks for an answer waits: a
// session handed a job ("pull main and rebuild") seldom writes back. One that
// says no reply is needed, or one sent back to a parent, waits on nothing. A
// reply clears only the session that sent it; you typing in the session clears
// them all; and none waits longer than 30 minutes.
const pendingHandovers = new Map<string, number>()
const NO_REPLY = /\bno reply (is )?needed\b/i
const ASKS_FOR_REPLY =
	/\?|\b(reply|respond|report (back|to me)|let me know|tell me|get back to me|send (me|back)|answer me|message me|ping me)\b/i
const HANDOVER_EXPIRES_MS = 30 * 60 * 1000
const YOUR_ORIGINS = ['composer', 'bridge']
// The name a peer's message is signed with: from-name="MCP".
const SENDER_NAME = /from-name="([^"]+)"/

const isWaitingOnSession = (nowMs: number) => {
	for (const [name, sentAtMs] of pendingHandovers) {
		if (nowMs - sentAtMs >= HANDOVER_EXPIRES_MS) pendingHandovers.delete(name)
	}
	return pendingHandovers.size > 0
}

// A background shell counts only when it is a build, compile check or test; a
// launched app, a dev server or a log tail left running is not something Claude
// is waiting on.
// Words are matched whole, and a script's name is split at "_", "." and "-", so
// build_app.py and `npm run build` count while checkout, testimonial and
// constraint do not; `npm run dev` is a server and does not either.
const TEST_WORDS = ['test', 'tests', 'testing', 'pytest', 'jest', 'vitest']
const COMPILE_WORDS = ['build', 'builds', 'building', 'check', 'checks']
// Build programs count only as a program run, written on their own in lower case:
// not inside a file's name (make_page.py) nor as a word in a description ("Make the page").
const BUILD_PROGRAM = /(^|[\s;&|(])(cargo|cmake|msbuild|ninja|make|gradle|dotnet|tsc)(?=\s|$)/
const LONG_JOB_WORDS = ['train', 'trains', 'training', 'retrain', 'retraining', 'render', 'renders', 'rendering']
const wordsIn = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9]+/))
const hasAny = (text: string, words: readonly string[]) => {
	const found = wordsIn(text)
	return words.some((word) => found.has(word))
}
const BUILD_COMMAND = {
	test: (text: string) => hasAny(text, [...TEST_WORDS, ...COMPILE_WORDS, ...LONG_JOB_WORDS]) || BUILD_PROGRAM.test(text),
}
// A program launched to look at: a Windows .exe, a macOS app opened with
// `open`, or a Linux AppImage.
const LAUNCHED_PROGRAM = /\.exe\b|\bopen\s+(-a\s+)?\S+\.app\b|\.AppImage\b/i

type BackgroundTask = { type: string; status: string; command?: string; description: string }

// Each path in a command reduced to its file's own name, so a folder on the way
// to it ("build-cache/...") is not read as the command.
const withoutFolders = (command: string) => command.replace(/[^\s"']*[\\/]/g, '')

const isRunning = (task: BackgroundTask) => task.status === 'running' || task.status === 'pending'

// A command running tests, even when a build script runs them (build.py --test).
const TEST_COMMAND = { test: (text: string) => hasAny(text, TEST_WORDS) }
const COMPILE_COMMAND = { test: (text: string) => hasAny(text, COMPILE_WORDS) || BUILD_PROGRAM.test(text) }

// A shell is judged by its command first; its description only when the command
// says nothing. A server or watcher left running is never waited on, whatever
// its description says ("Start dev server to test login").
const LEFT_RUNNING = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|watch)\b|\bhttp\.server\b|\b(serve|server|watch)\b|--watch\b|\btail\s+-[fF]\b/i
// A git command (checkout, pull, clone) is never a build or a test, even after a cd.
const GIT_COMMAND = /^\s*(cd\s+[^&;]*(&&|;)\s*)*git\s/i
const wordsOf = (task: BackgroundTask) => {
	if (GIT_COMMAND.test(task.command ?? '')) return ''
	const command = withoutFolders(task.command ?? '')
	if (BUILD_COMMAND.test(command)) return command
	if (LEFT_RUNNING.test(command)) return ''
	return task.description
}

const kindOfWait = (task: BackgroundTask): WaitingOn => {
	if (task.type === 'subagent' || task.type === 'workflow') return 'Agent'
	if (task.type !== 'shell') return 'Background Task'
	const words = wordsOf(task)
	if (TEST_COMMAND.test(words)) return 'Tests'
	if (COMPILE_COMMAND.test(words)) return 'Build'
	return 'Background Task'
}

// The job named under the word on the purple strip: its description when that is
// a short label, otherwise nothing (owner, 2026-12-18: a sentence cut to fit read
// as nonsense, and a script's name like build_shell.py means nothing to him).
// The shortest word, Waiting on Build, leaves room for 17.
const NAME_LENGTH = 16
const nameOfWait = (tasks: BackgroundTask[]) => {
	const first = tasks[0]
	if (first === undefined) return ''
	const label = first.description.trim().replace(/\s+/g, ' ')
	if (label === '' || label.length > NAME_LENGTH) return ''
	return tasks.length > 1 ? `${label} +${tasks.length - 1}` : label
}

// Owner, 2026-12-18: kept to one short line, since every session pays for it.
const SHORT_LABELS = {
	id: 'status-colors:short-labels',
	text: 'Background command descriptions: plain words, 16 letters or fewer, no file names, e.g. "MCP build", "Trim tests".',
	scope: 'session',
} as const

// Text set inside the strip's SVG picture.
const escapeXml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

// Claude Code keeps a "monitor" running for every artifact page a chat has
// published, re-started each time the chat resumes ("live updates for artifact
// https://claude.ai/artifact/... (re-armed on session resume)"); nobody waits on it.
const ARTIFACT_WATCHER = /^live updates for artifact\b/i

const isSomethingToWaitOn = (task: BackgroundTask) => {
	if (!isRunning(task)) return false
	if (task.type === 'monitor' && ARTIFACT_WATCHER.test(task.description)) return false
	// A monitor is Claude watching for something to finish: always waiting.
	if (task.type === 'subagent' || task.type === 'workflow' || task.type === 'monitor') return true
	if (task.type === 'shell') return BUILD_COMMAND.test(wordsOf(task))
	return false
}

// A program launched and left running that is not a build: left open to look at.
const isLeftOpen = (task: BackgroundTask) =>
	isRunning(task) && task.type === 'shell' && !isSomethingToWaitOn(task) && LAUNCHED_PROGRAM.test(task.command ?? '')

// A reply whose last paragraph asks something is waiting on an answer, even
// when the question's reason follows it on the same line. A "?" inside code or
// quotes is not a question.
const endsWithQuestion = (answer: string) => {
	const paragraphs = answer.trim().split(/\n\s*\n/)
	const last = (paragraphs[paragraphs.length - 1] ?? '').replace(/`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g, '')
	return /\?(?=[\s*_)\]]|$)/.test(last)
}

// A hatched banner: a dark strip under a faint diagonal hatch, a border in the
// status colour, the word on a dark plate; "////" left of centre, "\\\\" right.
const STRIP_HEIGHT = 22
const HATCH_PITCH = 16
const STRIPE_WIDTH = HATCH_PITCH / 2
// Enough stripes per side to reach the edge of any pane.
const STRIPES_PER_SIDE = 60
const HATCH_OPACITY = 0.22

// For 2 minutes after the colour changes to one that needs you, the stripes
// pulse in a wave running in to the word: lit 180-450 ms of a 1.5 s cycle,
// 90 ms between stripes.
const PULSE_SECONDS = 120
const PULSE_LIT_OPACITY = 1
const PULSE_WAVE_LENGTH = 16
const PULSING_STATES: Status[] = ['ready', 'question', 'error', 'usage', 'blocked', 'review', 'testing']

// While something runs, a scattering of stripes glows up and fades again,
// slowly and out of step, so the strip looks alive without pulling the eye.
// Each glowing stripe brightens over a quarter of its cycle and fades over the
// next quarter. Working is livelier than Waiting: more stripes, brighter, quicker.
type Shimmer = { share: number; litOpacity: number; shortestSeconds: number; longestSeconds: number }
const SHIMMER: Partial<Record<Status, Shimmer>> = {
	working: { share: 0.55, litOpacity: 0.85, shortestSeconds: 3, longestSeconds: 7 },
	waiting: { share: 0.35, litOpacity: 0.55, shortestSeconds: 5, longestSeconds: 11 },
}

// Owner, 2026-12-18: each time Claude finishes a message and the colour stays the
// same, the stripes react once at the brightness the strip's own glow already
// uses. After a shockwave and then a soft flutter, the owner asked for a shutter
// "like how PolyPalette does it": PolyPalette's own chevron flicker, each stripe
// starting at its own random moment. Owner, later that day: it, and the flicker
// into a new colour, slow down over their life and fall off slowly; the first
// steps are hard on-off, each later one takes more of its time to fade, and the
// last ones fade fully on and off.
const SETTLE_MS = 1600
const SETTLE_STEPS = 8
// Each step lasts this much longer than the one before.
const SETTLE_SLOWING = 1.45
// How lit the shutter comes on each time it comes on; it goes dark in between and at the end.
const SHUTTER_PEAKS = [1, 0.8, 0.6, 0.4]
const SHUTTER_SPREAD_MS = 300
// A redraw after this does not replay it.
const RIPPLE_SHOWS_MS = SHUTTER_SPREAD_MS + SETTLE_MS
const RIPPLE_DEFAULT_LIT_OPACITY = 0.85

// Owner, 2026-12-18: when the state changes, each stripe flickers from the old
// colour into the new one on its own, at its own moment, in the same steps.
// Owner, 2026-12-18: the full 1.6 s outstayed its welcome for a change of colour.
const CHANGE_MS = 1000
const CHANGE_SPREAD_MS = 300
// The stripes are dealt at random into this many groups, each flickering at its
// own moment: one flicker per stripe would not fit in the 131072 characters a
// picture may hold. A stripe whose own glow is lit gets a shutter of its own.
const CHANGE_GROUPS = 16
const SHUTTER_GROUPS = 16
const CHANGE_SHOWS_MS = CHANGE_SPREAD_MS + CHANGE_MS
const PICTURE_LIMIT = 131072
// The colour the strip had before the last change; '' when there is none to flicker from.
let changedFromColor = ''

// The settling flicker's moments: how far through its life each one is (0 to 1),
// and which step's value it shows there (-1 is how it started). A step holds its
// value, then changes to the next over the end part of the step that fades.
const SETTLE_KEYS = (() => {
	const first = (SETTLE_SLOWING - 1) / (SETTLE_SLOWING ** SETTLE_STEPS - 1)
	const keys: { at: number; step: number }[] = [{ at: 0, step: -1 }]
	let start = 0
	for (let step = 0; step < SETTLE_STEPS; step++) {
		const length = step === SETTLE_STEPS - 1 ? 1 - start : first * SETTLE_SLOWING ** step
		const fades = 0.05 + 0.95 * (step / (SETTLE_STEPS - 1)) ** 1.5
		if (start > (keys[keys.length - 1]?.at ?? 0) + 1e-6) keys.push({ at: start, step: step - 1 })
		keys.push({ at: start + length * fades, step })
		start += length
	}
	return keys
})()
// A number in as few characters as it can be written: 0.250 is ".25".
const short = (value: number, places: number) => value.toFixed(places).replace(/0+$/, '').replace(/\.$/, '').replace(/^0\./, '.') || '0'
const SETTLE_TIMES = SETTLE_KEYS.map((key) => short(key.at, 3)).join(';')
const shutterLevel = (step: number) => (step >= 0 && step % 2 === 0 ? (SHUTTER_PEAKS[step / 2] ?? 0) : 0)

// The same stripe gets the same timing on every redraw, so a resize does not
// reshuffle it: a fixed scramble of its number, from 0 up to 1.
const scramble = (seed: number) => {
	const x = Math.sin(seed * 12.9898) * 43758.5453
	return x - Math.floor(x)
}

// When the colour last changed; the pulse runs out PULSE_SECONDS after it.
let changedAtMs = 0

// Owner, 2026-12-18: a new picture (a shutter, a change of colour, a resize)
// must never restart the glow already playing. Every picture's clock starts at
// 0, so each stripe's glow and pulse are started part way through, at where
// they would be had they run since the session began: the clock time this
// picture is drawn at.
let drawnAtMs = 0
// How far into the repeat a stripe is: a start `begin` seconds in, repeating every `every`.
const intoRepeat = (seconds: number, begin: number, every: number) => (((seconds - begin) % every) + every) % every

// Mixes a hex colour toward black; amount 0 keeps it, 1 is black.
const darken = (hex: string, amount: number) => {
	const channel = (at: number) =>
		Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - amount))
			.toString(16)
			.padStart(2, '0')
	return `#${channel(1)}${channel(3)}${channel(5)}`
}

// What one stripe of the hatch is: where it sits, its own glow or pulse, and
// how bright that glow is at any moment of this picture. `side` -1 is left of
// centre ("/"), 1 right ("\\").
const stripePlan = (side: number, index: number, pulseSeconds: number, shimmers: Shimmer | undefined, height: number) => {
	const near = index * HATCH_PITCH
	const far = near + STRIPE_WIDTH
	const x = (at: number) => side * at
	const points = `${x(near)},0 ${x(far)},0 ${x(far + height)},${height} ${x(near + height)},${height}`
	// The outermost stripe of each wave lights first, the one by the word last.
	const delayMs = (PULSE_WAVE_LENGTH - 1 - (index % PULSE_WAVE_LENGTH)) * 90
	const seed = side * 1000 + index
	const glow = shimmers ? shimmerTiming(seed, shimmers) : undefined
	const drawnAt = drawnAtMs / 1000
	const sinceChange = (drawnAtMs - changedAtMs) / 1000
	const delay = delayMs / 1000
	const pulseBegin = sinceChange < delay ? delay - sinceChange : -intoRepeat(sinceChange, delay, 1.5)
	const glowBegin = glow ? -intoRepeat(drawnAt, glow.begin, glow.seconds) : 0
	const pulse =
		pulseSeconds > 0
			? `<animate attributeName="fill-opacity" values="${HATCH_OPACITY};${PULSE_LIT_OPACITY};${HATCH_OPACITY}" keyTimes="0;0.12;0.3" calcMode="discrete" dur="1.5s" begin="${pulseBegin.toFixed(2)}s" end="${pulseSeconds}s" repeatCount="indefinite"/>`
			: glow
				? `<animate attributeName="fill-opacity" values="${HATCH_OPACITY};${glow.lit};${HATCH_OPACITY};${HATCH_OPACITY}" keyTimes="0;0.25;0.5;1" dur="${glow.seconds.toFixed(2)}s" begin="${glowBegin.toFixed(2)}s" repeatCount="indefinite"/>`
				: ''
	// The glow's own brightness `ms` into this picture.
	const ambientAt = (ms: number) => {
		const seconds = ms / 1000
		if (pulseSeconds > 0) {
			if (sinceChange + seconds < delay || seconds >= pulseSeconds) return HATCH_OPACITY
			const phase = intoRepeat(sinceChange + seconds, delay, 1.5) / 1.5
			return phase >= 0.12 && phase < 0.3 ? PULSE_LIT_OPACITY : HATCH_OPACITY
		}
		if (!glow) return HATCH_OPACITY
		const phase = intoRepeat(drawnAt + seconds, glow.begin, glow.seconds) / glow.seconds
		if (phase < 0.25) return HATCH_OPACITY + (glow.lit - HATCH_OPACITY) * (phase / 0.25)
		if (phase < 0.5) return glow.lit - (glow.lit - HATCH_OPACITY) * ((phase - 0.25) / 0.25)
		return HATCH_OPACITY
	}
	return { points, seed, pulse, ambientAt, steady: pulse === '' }
}

// Owner, 2026-12-18: the shutter must not replace or reset the stripe's own
// glow; where both light a stripe, the brighter of the two shows, never more
// than the shutter's own top brightness. Drawn as a second copy of the stripe on
// top, its opacity worked out at each moment so the two together come to the
// brighter one.
const shutterValues = (lit: number, beginMs: number, ambientAt: (ms: number) => number) =>
	SETTLE_KEYS.map((key) => {
		const level = shutterLevel(key.step)
		const wanted = level === 0 ? 0 : HATCH_OPACITY + (lit - HATCH_OPACITY) * level
		const ambient = ambientAt(beginMs + key.at * SETTLE_MS)
		return short(wanted > ambient && ambient < 1 ? (wanted - ambient) / (1 - ambient) : 0, 2)
	}).join(';')
const settle = (attribute: string, values: string, beginMs: number, freeze = false, lifeMs = SETTLE_MS) =>
	`<animate attributeName="${attribute}" values="${values}" keyTimes="${SETTLE_TIMES}" dur="${lifeMs / 1000}s" begin="${beginMs / 1000}s"${freeze ? ' fill="freeze"' : ''}/>`

// One side of the hatch. With `changeFrom`, each group starts on the old colour,
// flickers between the two at its own moment, and stays on the new. With
// `ripple`, the shutter is drawn over it at that brightness.
const hatchSide = (side: number, color: string, pulseSeconds: number, shimmers: Shimmer | undefined, height: number, ripple: number, changeFrom: string) => {
	const plans = Array.from({ length: STRIPES_PER_SIDE }, (_, index) => stripePlan(side, index, pulseSeconds, shimmers, height))
	let hatch = ''
	if (changeFrom === '') {
		for (const plan of plans) hatch += `<polygon points="${plan.points}" fill="${color}" fill-opacity="${HATCH_OPACITY}">${plan.pulse}</polygon>`
	} else {
		const groups: string[] = Array.from({ length: CHANGE_GROUPS }, () => '')
		for (const plan of plans) {
			const group = Math.floor(scramble(plan.seed * 17) * CHANGE_GROUPS)
			groups[group] += `<polygon points="${plan.points}" fill-opacity="${HATCH_OPACITY}">${plan.pulse}</polygon>`
		}
		const colours = SETTLE_KEYS.map((key, at) => (at === SETTLE_KEYS.length - 1 || (key.step >= 0 && key.step % 2 === 0) ? color : changeFrom)).join(';')
		hatch = groups
			.map((stripes, group) => {
				if (stripes === '') return ''
				const beginMs = Math.round(((group + (side > 0 ? 0.5 : 0)) / CHANGE_GROUPS) * CHANGE_SPREAD_MS)
				return `<g fill="${changeFrom}">${settle('fill', colours, beginMs, true, CHANGE_MS)}${stripes}</g>`
			})
			.join('')
	}
	if (ripple <= 0) return hatch
	const shared: string[] = Array.from({ length: SHUTTER_GROUPS }, () => '')
	let ownShutters = ''
	const groupBegin = (group: number) => Math.round(((group + (side > 0 ? 0.5 : 0)) / SHUTTER_GROUPS) * SHUTTER_SPREAD_MS)
	for (const plan of plans) {
		const group = Math.floor(scramble(plan.seed * 19) * SHUTTER_GROUPS)
		// A stripe whose glow stays dark while the shutter plays can share its group's.
		const darkThrough = SETTLE_KEYS.every((key) => plan.ambientAt(groupBegin(group) + key.at * SETTLE_MS) < HATCH_OPACITY + 0.02)
		if (plan.steady || darkThrough) shared[group] += `<polygon points="${plan.points}"/>`
		else ownShutters += `<polygon points="${plan.points}" fill="${color}" fill-opacity="0">${settle('fill-opacity', shutterValues(ripple, groupBegin(group), plan.ambientAt), groupBegin(group))}</polygon>`
	}
	const steadyValues = (beginMs: number) => shutterValues(ripple, beginMs, () => HATCH_OPACITY)
	return (
		hatch +
		shared
			.map((stripes, group) =>
				stripes === '' ? '' : `<g fill="${color}" fill-opacity="0">${settle('fill-opacity', steadyValues(groupBegin(group)), groupBegin(group))}${stripes}</g>`,
			)
			.join('') +
		ownShutters
	)
}

const shimmerTiming = (seed: number, look: Shimmer) => {
	if (scramble(seed) >= look.share) return undefined
	const seconds = look.shortestSeconds + scramble(seed + 1) * (look.longestSeconds - look.shortestSeconds)
	return { seconds, begin: scramble(seed + 2) * seconds, lit: look.litOpacity }
}

// Bold 11px monospace with 1.4px tracking runs about 8px a letter.
const plateWidthOf = (word: string) => word.length * 8 + 28

// The strip's drawing: `length` "100%" fills the row's width.
// The countdown, or the job waited on, at the strip's right-hand end: the word's
// lettering on its own dark plate, 6px in from the border. No width rule hides it:
// VS Code draws the strip as a picture narrower than it shows, so one hid the
// countdown on every strip there (2026-12-15).
const RIGHT_INSET = 6
// Consolas 11px bold with 1.4px tracking measured 7.4px a letter in Chrome.
const RIGHT_LETTER_WIDTH = 7.4
const rightPlateWidthOf = (text: string) => Math.ceil(text.length * RIGHT_LETTER_WIDTH) + 28
const rightText = (text: string, color: string, ground: string) => {
	const plateWidth = rightPlateWidthOf(text)
	return (
		`<svg x="100%" y="0" overflow="visible">` +
		`<rect x="${-RIGHT_INSET - plateWidth}" y="3" width="${plateWidth}" height="${STRIP_HEIGHT - 6}" fill="${ground}"/>` +
		`<text x="${-RIGHT_INSET - 14}" y="15" text-anchor="end" font-family="Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4" fill="${color}">${escapeXml(text)}</text>` +
		'</svg>'
	)
}

const flatStrip = (look: Look, pulseSeconds: number, shimmers: Shimmer | undefined, length: string, centre: string, rightWords = '', ripple = 0, changeFrom = '') => {
	const word = look.label.toUpperCase()
	const plateWidth = plateWidthOf(word)
	const ground = darken(look.color, 0.85)
	// With words at the right end, the word and the split of the hatch move left by
	// half their plate, so on a narrow strip the two sit side by side, not on top.
	const shift = rightWords === '' ? 0 : Math.round((rightPlateWidthOf(rightWords) + RIGHT_INSET) / 2)
	const left = hatchSide(-1, look.color, pulseSeconds, shimmers, STRIP_HEIGHT, ripple, changeFrom)
	const right = hatchSide(1, look.color, pulseSeconds, shimmers, STRIP_HEIGHT, ripple, changeFrom)
	return (
		`<rect width="${length}" height="${STRIP_HEIGHT}" fill="${ground}"/>` +
		`<g transform="translate(${-shift} 0)">` +
		`<svg x="${centre}" y="0" overflow="visible">` +
		`<defs><clipPath id="left"><rect x="-2000" width="2000" height="${STRIP_HEIGHT}"/></clipPath>` +
		`<clipPath id="right"><rect width="2000" height="${STRIP_HEIGHT}"/></clipPath></defs>` +
		`<g clip-path="url(#left)">${left}</g><g clip-path="url(#right)">${right}</g></svg></g>` +
		// Half of a 3px stroke on the edge is clipped, leaving a 1.5px border.
		`<rect width="${length}" height="${STRIP_HEIGHT}" fill="none" stroke="${look.color}" stroke-width="3"/>` +
		`<g transform="translate(${-shift} 0)"><svg x="${centre}" y="0" overflow="visible">` +
		`<rect x="${-plateWidth / 2}" y="3" width="${plateWidth}" height="${STRIP_HEIGHT - 6}" fill="${ground}"/>` +
		// The word sits on whole pixels: its baseline on a whole row, and nudged half
		// a pixel at odd strip widths, where the centre falls between two pixels.
		// Off whole pixels it blurs on screens that smooth text in grey.
		`<text class="word" x="0" y="15" text-anchor="middle" font-family="Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4" fill="${look.wordColor ?? '#e6e6e6'}">${word}</text>` +
		'</svg></g>' +
		(rightWords === '' ? '' : rightText(rightWords, look.wordColor ?? '#e6e6e6', ground))
	)
}

// One rule per odd width up to 2000 pixels, about 70 KB of the 128 KB a picture may hold.
let oddWidthNudge = '<style>'
for (let width = 101; width < 2000; width += 2) {
	oddWidthNudge += `@media(min-width:${width}px)and(max-width:${width}.9px){.word{transform:translateX(.5px)}}`
}
oddWidthNudge += '</style>'

// Owner, 2026-12-18 (a trial): with the job waited on named, the strip is twice
// as tall, the word on top and the job under it on the same plate, a short bar
// the width of the word in the status colour between them, so the job no longer
// runs along the strip.
const TWO_LINE_HEIGHT = STRIP_HEIGHT * 2
// Owner, 2026-12-18: the job is said tersely, never wider than the word above it;
// it is cut at a whole word, keeping the "+2" of how many more.
const tersely = (text: string, letters: number) => {
	if (text.length <= letters) return text
	const more = text.match(/ \+\d+$/)?.[0] ?? ''
	const words = text.slice(0, text.length - more.length).replace(/…$/, '')
	const room = letters - more.length
	const cut = words.slice(0, room - 1)
	const atWord = cut.lastIndexOf(' ')
	return `${(atWord > room / 3 ? cut.slice(0, atWord) : cut).trimEnd()}…${more}`
}

const twoLineStrip = (look: Look, pulseSeconds: number, shimmers: Shimmer | undefined, job: string, ripple = 0, changeFrom = '') => {
	const height = TWO_LINE_HEIGHT
	const word = look.label.toUpperCase()
	const textWidth = plateWidthOf(word) - 28
	const below = tersely(job, Math.floor(textWidth / RIGHT_LETTER_WIDTH))
	const plateWidth = plateWidthOf(word)
	const ground = darken(look.color, 0.85)
	const wordColor = look.wordColor ?? '#e6e6e6'
	const left = hatchSide(-1, look.color, pulseSeconds, shimmers, height, ripple, changeFrom)
	const right = hatchSide(1, look.color, pulseSeconds, shimmers, height, ripple, changeFrom)
	const barWidth = textWidth
	return (
		`<rect width="100%" height="${height}" fill="${ground}"/>` +
		`<svg x="50%" y="0" overflow="visible">` +
		`<defs><clipPath id="left"><rect x="-2000" width="2000" height="${height}"/></clipPath>` +
		`<clipPath id="right"><rect width="2000" height="${height}"/></clipPath></defs>` +
		`<g clip-path="url(#left)">${left}</g><g clip-path="url(#right)">${right}</g></svg>` +
		`<rect width="100%" height="${height}" fill="none" stroke="${look.color}" stroke-width="3"/>` +
		`<svg x="50%" y="0" overflow="visible">` +
		`<rect x="${-plateWidth / 2}" y="3" width="${plateWidth}" height="${height - 6}" fill="${ground}"/>` +
		`<text class="word" x="0" y="17" text-anchor="middle" font-family="Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4" fill="${wordColor}">${word}</text>` +
		`<rect x="${-barWidth / 2}" y="${height / 2}" width="${barWidth}" height="1" fill="${look.color}"/>` +
		`<text class="word" x="0" y="35" text-anchor="middle" font-family="Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4" fill="${wordColor}" fill-opacity="0.75">${escapeXml(below)}</text>` +
		'</svg>'
	)
}

const stripHeightFor = (below: string) => (below === '' ? STRIP_HEIGHT : TWO_LINE_HEIGHT)

// `ripple` is the brightness of a shutter to run once, 0 for none; `rippleId` makes
// each one a new picture, so the app plays it again. `changeFrom` is the colour
// the stripes flicker in from, '' for none; `changeId` does the same for it.
const hatchedStrip = (look: Look, pulseSeconds: number, shimmers: Shimmer | undefined, rightWords = '', below = '', ripple = 0, rippleId = 0, changeFrom = '', changeId = 0): string => {
	const picture = drawStrip(look, pulseSeconds, shimmers, rightWords, below, ripple, rippleId, changeFrom, changeId)
	if (picture.length <= PICTURE_LIMIT) return picture
	// Too big to be drawn at all: leave out the shutter first, then the colour flicker.
	if (ripple > 0) return hatchedStrip(look, pulseSeconds, shimmers, rightWords, below, 0, 0, changeFrom, changeId)
	return drawStrip(look, pulseSeconds, shimmers, rightWords, below, 0, 0, '', 0)
}
const drawStrip = (look: Look, pulseSeconds: number, shimmers: Shimmer | undefined, rightWords: string, below: string, ripple: number, rippleId: number, changeFrom: string, changeId: number) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${stripHeightFor(below)}">` +
	(ripple > 0 ? `<!--ripple ${rippleId}-->` : '') +
	(changeFrom !== '' ? `<!--change ${changeId}-->` : '') +
	oddWidthNudge +
	(below === '' ? flatStrip(look, pulseSeconds, shimmers, '100%', '50%', rightWords, ripple, changeFrom) : twoLineStrip(look, pulseSeconds, shimmers, below, ripple, changeFrom)) +
	'</svg>'

async function set($: EngineInterface, next: Status) {
	const previous = await read($, status)
	if (previous === next) return
	changedFromColor = LOOK[previous].color
	changedAtMs = await $.clock.now()
	await update($, status, () => next)
}

// A Ready nobody has touched for an hour goes Inactive by itself.
const READY_EXPIRES_MS = 60 * 60 * 1000
const READY_CHECK_MS = 60 * 1000

export const register: Register = on => {
	on('session.start', async ($, e, next) => {
		// A reload forgets when the colour last changed; the hour starts again.
		if (changedAtMs === 0) changedAtMs = await $.clock.now()
		$.clock.every(READY_CHECK_MS, () => {
			void (async () => {
				const current = await read($, status)
				if (current === 'ready' && (await $.clock.now()) - changedAtMs >= READY_EXPIRES_MS) await set($, 'inactive')
				// Once a Windows scheduled task has run, count down to its next run, or
				// stop waiting on it when there is none.
				// 0 is a run whose time could not be read, not one that is due.
				const due = await read($, nextRunAt)
				if (current === 'scheduled' && due !== 0 && due <= (await $.clock.now())) {
					const run = await nextWindowsRun($)
					if (run !== undefined) await update($, nextRunAt, () => run)
					else if ((await read($, windowsTasks)).length === 0) await set($, hidBackgroundTask ? 'waiting' : 'inactive')
				}
			})()
		})
		// The countdown redraws once a second, only while it shows.
		$.clock.every(1000, () => {
			void (async () => {
				if ((await read($, status)) !== 'scheduled' || (await read($, nextRunAt)) === 0) return
				await update($, tick, (count) => count + 1)
			})()
		})
		return next(e)
	})

	// A prompt that starts a turn (none running) says where the turn came from.
	on('prompt.submit', async ($, e, next) => {
		const isPeer = PEER_ORIGINS.includes(e.origin.kind)
		// Another session answered: stop waiting on it. A reply without a name
		// clears the longest-waiting one.
		if (isPeer && pendingHandovers.size > 0) {
			const sender = SENDER_NAME.exec(e.text)?.[1]
			if (sender !== undefined) pendingHandovers.delete(sender)
			else pendingHandovers.delete(pendingHandovers.keys().next().value as string)
		}
		// You typed in the session: you are here, nothing is waited on.
		if (YOUR_ORIGINS.includes(e.origin.kind)) pendingHandovers.clear()
		if (e.turnId === undefined) {
			isPeerTurnWhileInactive = isPeer && (await read($, status)) === 'inactive'
		}
		return next(e)
	})

	// Claude finished a message (a reply, or a step between tool calls) on the main
	// loop: the strip ripples once, unless the colour just changed.
	on('turn.step', async function* ($, e, next) {
		const result = yield* next(e)
		if (e.agentId === undefined) {
			const now = await $.clock.now()
			await update($, rippleAt, () => now)
		}
		return result
	})

	on('turn.start', async ($, e, next) => {
		if (e.agentId === undefined) {
			isWaitingOnBackground = false
			isWaitingOnSchedule = false
			isLeftForReview = false
			didPush = false
			hitUsageLimit = false
			if (!isPeerTurnWhileInactive) await set($, 'working')
		}
		return next(e)
	})

	// The end of a main-loop turn; lists the background work still in flight.
	on('classic.Stop', async ($, e, next) => {
		const tasks = e.background_tasks ?? []
		isWaitingOnBackground = tasks.some(isSomethingToWaitOn)
		// A scheduled run still to come (/loop, a timed wake-up, a scheduled task):
		// the session comes back by itself. The soonest one is counted down to.
		// A Windows scheduled task the session created counts too.
		const crons = e.session_crons ?? []
		const now = await $.clock.now()
		const runs = crons.map((cron) => nextCronRun(cron.schedule, now)).filter((run): run is number => run !== undefined)
		const windowsRun = await nextWindowsRun($)
		if (windowsRun !== undefined && windowsRun !== 0) runs.push(windowsRun)
		isWaitingOnSchedule = crons.length > 0 || windowsRun !== undefined
		isLeftForReview = tasks.some(isLeftOpen)
		hidBackgroundTask = false
		if (isWaitingOnBackground) {
			const kinds = tasks.filter(isSomethingToWaitOn).map(kindOfWait)
			const kind = WAITING_ON.find((each) => kinds.includes(each)) ?? 'Background Task'
			await update($, waitingOn, () => kind)
			const named = nameOfWait(tasks.filter((task) => isSomethingToWaitOn(task) && kindOfWait(task) === kind))
			await update($, waitingFor, () => named)
			// A build, test or agent outranks the schedule; a watcher or other unnamed job does not.
			if (kind === 'Background Task' && isWaitingOnSchedule) {
				isWaitingOnBackground = false
				hidBackgroundTask = true
			}
		}
		if (isWaitingOnSchedule) await update($, nextRunAt, () => (runs.length > 0 ? Math.min(...runs) : 0))
		if (isWaitingOnBackground && (await read($, status)) === 'ready') await set($, 'waiting')
		else if (isWaitingOnSchedule && (await read($, status)) === 'ready') await set($, 'scheduled')
		else if (isLeftForReview && (await read($, status)) === 'ready') await set($, 'review')
		return next(e)
	})

	// A turn that died on an API error; the usage limit gets its own words.
	on('classic.StopFailure', async ($, e, next) => {
		if (USAGE_ERRORS.includes(e.error)) {
			hitUsageLimit = true
			await set($, 'usage')
		}
		return next(e)
	})

	// Only a permission prompt that is actually put to the person; an ask that
	// auto mode settles by itself never reaches this event.
	on('classic.PermissionRequest', async ($, e, next) => {
		await set($, 'question')
		return next(e)
	})

	on('tool.call', async ($, e, next) => {
		if (e.tool === 'AskUserQuestion') await set($, 'question')
		const ran = await next(e)
		if (e.tool === 'Bash' || e.tool === 'PowerShell') {
			// Only a push that went through: a refused one is what you need to see.
			if (PUSH_COMMAND.test(String(e.command ?? '')) && pushWentThrough(ran)) didPush = true
			const created = createdWindowsTasks(String(e.command ?? ''))
			if (created.length > 0) {
				await update($, windowsTasks, (names) => [...names.filter((name) => !created.includes(name)), ...created])
			}
		}
		if (e.tool === 'SendMessage') {
			const sent = e as unknown as { to?: unknown; message?: unknown }
			const message = String(sent.message ?? '')
			// "MCP [11451e]" and "MCP" are the same session.
			const to = String(sent.to ?? '').replace(/\s*\[[^\]]*\]$/, '')
			if (message !== '' && to !== '' && to !== 'main' && !NO_REPLY.test(message) && ASKS_FOR_REPLY.test(message)) {
				pendingHandovers.delete(to)
				pendingHandovers.set(to, await $.clock.now())
			}
		}
		if ((await read($, status)) === 'question') {
			await set($, isPeerTurnWhileInactive ? 'inactive' : 'working')
		}
		return ran
	})

	on('turn.complete', async ($, e, next) => {
		if (e.agentId !== undefined) return next(e)
		const isPeerTurn = isPeerTurnWhileInactive
		isPeerTurnWhileInactive = false
		// A phrase only quoted or shown as code is being talked about, not said:
		// a reply explaining the strip must not light it.
		const spoken = e.answer.replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, '')
		const asksForTesting = ASKS_FOR_TESTING.test(spoken)
		const isBlocked = SAYS_BLOCKED.test(spoken)
		if (hitUsageLimit) await set($, 'usage')
		else if (e.reason === 'error' || e.reason === 'refusal') await set($, 'error')
		// A question wins over blocked and testing: it waits on an answer.
		else if (endsWithQuestion(e.answer)) await set($, 'question')
		else if (isBlocked) await set($, 'blocked')
		else if (asksForTesting) await set($, 'testing')
		// A reply to another session is not news for you, unless it left an agent,
		// build or other job running: that shows as waiting like any other turn.
		else if (isPeerTurn && !isWaitingOnBackground && !isWaitingOnSchedule && !hidBackgroundTask) await set($, 'inactive')
		else if (isWaitingOnSession(await $.clock.now())) await set($, 'handover')
		else if (isWaitingOnBackground) await set($, 'waiting')
		else if (isWaitingOnSchedule) await set($, 'scheduled')
		else if (isLeftForReview) await set($, 'review')
		else await set($, didPush ? 'inactive' : 'ready')
		return next(e)
	})

	on('prompt.compose', async ($, e, next) => {
		const composed = await next(e)
		return { ...composed, sections: [...composed.sections, SHORT_LABELS] }
	})

	// Your own /compact closes the chat's work: nothing left to read.
	on('session.compact', { trigger: 'manual' }, async ($, e, next) => {
		const compacted = await next(e)
		if (e.agentId === undefined && compacted.skip === undefined) await set($, 'inactive')
		return compacted
	})

	// The strip sits in the row directly above the message box, never in a
	// column of its own; a survey there takes the row while it asks.
	on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
		if (e.props.hasSurvey) return next(e)
		const elements = $.ui.resolve(e)
		const { Box, Text, Button } = elements
		const current = await read($, status)
		const look = current === 'waiting' ? { ...LOOK.waiting, label: `Waiting on ${await read($, waitingOn)}` } : LOOK[current]
		// Waiting on Schedule counts down to the next run; reading the tick redraws it each second.
		await read($, tick)
		const runAt = current === 'scheduled' ? await read($, nextRunAt) : 0
		const timeLeft = runAt === 0 ? '' : countdown(runAt - (await $.clock.now()))
		// Owner, 2026-12-18: the job's own description at the right-hand end took too
		// much room and looked bad; it goes on a second line under the word instead.
		const rightWords = timeLeft
		const below = current === 'waiting' ? await read($, waitingFor) : ''
		// States that only want to be seen can be pressed: pressing the strip says
		// "seen", and it goes quiet.
		const isPressable = current === 'ready' || current === 'review' || current === 'testing'
		const markSeen = () => void set($, 'inactive')
		// The terminal has no drawing element; it keeps the plain coloured word.
		if ('Svg' in elements) {
			const { Svg } = elements
			// A redraw mid-pulse (a resize) pulses only for what is left of the 2 minutes.
			const elapsedSeconds = ((await $.clock.now()) - changedAtMs) / 1000
			const pulseSeconds = PULSING_STATES.includes(current)
				? Math.max(0, Math.round(PULSE_SECONDS - elapsedSeconds))
				: 0
			const shimmers = SHIMMER[current]
			drawnAtMs = await $.clock.now()
			const rippledAtMs = await read($, rippleAt)
			const isRippling = rippledAtMs > changedAtMs && (await $.clock.now()) - rippledAtMs < RIPPLE_SHOWS_MS
			const ripple = isRippling ? (shimmers?.litOpacity ?? RIPPLE_DEFAULT_LIT_OPACITY) : 0
			const changeFrom = changedFromColor !== look.color && (await $.clock.now()) - changedAtMs < CHANGE_SHOWS_MS ? changedFromColor : ''
			const strip = (isAnimated: boolean) => (
				<Box flexDirection="column" flexGrow={1}>
					<Svg
						source={hatchedStrip(look, pulseSeconds, shimmers, rightWords, below, ripple, rippledAtMs, changeFrom, changedAtMs)}
						alt={look.label}
						height={stripHeightFor(below)}
						isInteractive={isAnimated && (pulseSeconds > 0 || shimmers !== undefined || ripple > 0 || changeFrom !== '') ? true : undefined}
					/>
				</Box>
			)
			// Only the desktop app draws a picture inside a button; VS Code and the
			// phone draw a button's label alone, so there the strip keeps a tick.
			if (isPressable && e.surface === 'desktop') {
				// A button may only hold a still picture; an SVG picture still plays its pulse.
				return (
					<Button key="seen" plain label={look.label} onPress={markSeen}>
						{strip(false)}
					</Button>
				)
			}
			return (
				<Box flexDirection="row" alignItems="center">
					{strip(true)}
					{isPressable ? <Button key="seen" plain label={'✓'} onPress={markSeen} /> : undefined}
				</Box>
			)
		}
		const word = (
			<Text bold color="#202020" backgroundColor={look.color}>
				{rightWords === '' ? look.label : `${look.label}  ${rightWords}`}
			</Text>
		)
		return (
			<Box flexDirection="row" justifyContent="center" backgroundColor={look.color} flexGrow={1}>
				{isPressable ? (
					<Button key="seen" plain label={look.label} onPress={markSeen}>
						{word}
					</Button>
				) : (
					word
				)}
			</Box>
		)
	})
}
