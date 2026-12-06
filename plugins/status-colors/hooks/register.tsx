import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Status } from '../types'

const PANE = 'status-colors'
const status = atom({ plugin: 'status-colors', key: 'status' } as const, 'ready', {
	shape: 'status-1',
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
	// A build, check or subagent still running in the background.
	waiting: { color: '#a778d6', label: 'Waiting' },
	// Work was handed to another Claude session and its reply has not come back.
	handover: { color: '#c2722e', label: 'Waiting on Session' },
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

// Set when the turn ends with a build, check or agent still running.
let isWaitingOnBackground = false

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

// Set when a tool call was refused by the permission check this turn.
let wasDenied = false
// A reply saying the work cannot go on without you.
const SAYS_BLOCKED =
	/\b(blocked (on|by)|(can't|cannot|can not) (continue|go on|proceed) (until|without)|needs? (you|your) to (sign in|log in|approve|allow|run|authori[sz]e)|was (denied|blocked) by the permission)/i

// Set when the turn died on the account's usage limit.
let hitUsageLimit = false
const USAGE_ERRORS = ['rate_limit', 'billing_error']

// Messages sent to other sessions still waiting on a reply. A message that says
// no reply is needed, or one sent back to a parent, waits on nothing.
let pendingHandovers = 0
const NO_REPLY = /\bno reply (is )?needed\b/i

// A background shell counts only when it is a build, compile check or test; a
// launched app, a dev server or a log tail left running is not something Claude
// is waiting on.
// A word that starts with build, test or check counts too (build_app.py,
// `npm run build`, tests); `npm run dev` is a server and does not.
const BUILD_COMMAND =
	/\b(cargo|cmake|msbuild|ninja|make|gradle|dotnet|tsc|pytest|jest|vitest|build\w*|test\w*|check\w*)\b/i
// A program launched to look at: a Windows .exe, a macOS app opened with
// `open`, or a Linux AppImage.
const LAUNCHED_PROGRAM = /\.exe\b|\bopen\s+(-a\s+)?\S+\.app\b|\.AppImage\b/i

type BackgroundTask = { type: string; status: string; command?: string; description: string }

// Each path in a command reduced to its file's own name, so a folder on the way
// to it ("build-cache/...") is not read as the command.
const withoutFolders = (command: string) => command.replace(/[^\s"']*[\\/]/g, '')

const isRunning = (task: BackgroundTask) => task.status === 'running' || task.status === 'pending'

const isSomethingToWaitOn = (task: BackgroundTask) => {
	if (!isRunning(task)) return false
	if (task.type === 'subagent' || task.type === 'workflow') return true
	if (task.type === 'shell') return BUILD_COMMAND.test(`${withoutFolders(task.command ?? '')} ${task.description}`)
	return false
}

// A program launched and left running that is not a build: left open to look at.
const isLeftOpen = (task: BackgroundTask) =>
	isRunning(task) && task.type === 'shell' && !isSomethingToWaitOn(task) && LAUNCHED_PROGRAM.test(task.command ?? '')

// The narrowest the pane may be asked for.
// On the desktop app, ask for the small minimized form rather than a whole
// column; a surface without it opens the pane as usual.
const OPEN = { id: PANE, title: 'Status', columns: 24, rows: 1, placement: 'widget' } as const

// A reply whose last line ends in "?" is waiting on an answer.
const endsWithQuestion = (answer: string) => {
	const lines = answer.trim().split('\n').filter(line => line.trim() !== '')
	return (lines[lines.length - 1] ?? '').trim().endsWith('?')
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

// When the colour last changed; the pulse runs out PULSE_SECONDS after it.
let changedAtMs = 0

// Mixes a hex colour toward black; amount 0 keeps it, 1 is black.
const darken = (hex: string, amount: number) => {
	const channel = (at: number) =>
		Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - amount))
			.toString(16)
			.padStart(2, '0')
	return `#${channel(1)}${channel(3)}${channel(5)}`
}

// One stripe of the hatch; `side` -1 is left of centre ("/"), 1 right ("\").
const stripe = (side: number, index: number, color: string, pulseSeconds: number) => {
	const near = index * HATCH_PITCH
	const far = near + STRIPE_WIDTH
	const x = (at: number) => side * at
	const points = `${x(near)},0 ${x(far)},0 ${x(far + STRIP_HEIGHT)},${STRIP_HEIGHT} ${x(near + STRIP_HEIGHT)},${STRIP_HEIGHT}`
	// The outermost stripe of each wave lights first, the one by the word last.
	const delayMs = (PULSE_WAVE_LENGTH - 1 - (index % PULSE_WAVE_LENGTH)) * 90
	const pulse =
		pulseSeconds > 0
			? `<animate attributeName="fill-opacity" values="${HATCH_OPACITY};${PULSE_LIT_OPACITY};${HATCH_OPACITY}" keyTimes="0;0.12;0.3" calcMode="discrete" dur="1.5s" begin="${delayMs / 1000}s" end="${pulseSeconds}s" repeatCount="indefinite"/>`
			: ''
	return `<polygon points="${points}" fill="${color}" fill-opacity="${HATCH_OPACITY}">${pulse}</polygon>`
}

// Bold 11px monospace with 1.4px tracking runs about 8px a letter.
const plateWidthOf = (word: string) => word.length * 8 + 28

// The strip's drawing, lying flat: `length` "100%" fills the pane's width; a
// number of pixels is used for the upright strip, which turns this on its side.
const flatStrip = (look: Look, pulseSeconds: number, length: string, centre: string) => {
	const word = look.label.toUpperCase()
	const plateWidth = plateWidthOf(word)
	const ground = darken(look.color, 0.85)
	let left = ''
	let right = ''
	for (let index = 0; index < STRIPES_PER_SIDE; index++) {
		left += stripe(-1, index, look.color, pulseSeconds)
		right += stripe(1, index, look.color, pulseSeconds)
	}
	return (
		`<rect width="${length}" height="${STRIP_HEIGHT}" fill="${ground}"/>` +
		`<svg x="${centre}" y="0" overflow="visible">` +
		`<defs><clipPath id="left"><rect x="-2000" width="2000" height="${STRIP_HEIGHT}"/></clipPath>` +
		`<clipPath id="right"><rect width="2000" height="${STRIP_HEIGHT}"/></clipPath></defs>` +
		`<g clip-path="url(#left)">${left}</g><g clip-path="url(#right)">${right}</g></svg>` +
		// Half of a 3px stroke on the edge is clipped, leaving a 1.5px border.
		`<rect width="${length}" height="${STRIP_HEIGHT}" fill="none" stroke="${look.color}" stroke-width="3"/>` +
		`<svg x="${centre}" y="0" overflow="visible">` +
		`<rect x="${-plateWidth / 2}" y="3" width="${plateWidth}" height="${STRIP_HEIGHT - 6}" fill="${ground}"/>` +
		`<text x="0" y="${STRIP_HEIGHT / 2}" text-anchor="middle" dominant-baseline="central" font-family="Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4" fill="${look.wordColor ?? '#e6e6e6'}">${word}</text>` +
		'</svg>'
	)
}

const hatchedStrip = (look: Look, pulseSeconds: number) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${STRIP_HEIGHT}">` +
	flatStrip(look, pulseSeconds, '100%', '50%') +
	'</svg>'

// Hatch shown above and below the word on the upright strip.
const UPRIGHT_HATCH_LENGTH = 140

// How tall the upright strip is for a word.
const uprightLength = (look: Look) => plateWidthOf(look.label) + 2 * UPRIGHT_HATCH_LENGTH

// The same strip stood on end, the word reading bottom to top: for a pane the
// app has put in a column of its own, so the column can be dragged narrow.
const uprightStrip = (look: Look, pulseSeconds: number) => {
	const length = uprightLength(look)
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${STRIP_HEIGHT}" height="${length}">` +
		`<g transform="translate(0 ${length}) rotate(-90)">` +
		flatStrip(look, pulseSeconds, `${length}`, `${length / 2}`) +
		'</g></svg>'
	)
}

async function set($: EngineInterface, next: Status) {
	if ((await read($, status)) === next) return
	changedAtMs = await $.clock.now()
	await update($, status, () => next)
}

// A Ready nobody has touched for an hour goes Inactive by itself.
const READY_EXPIRES_MS = 60 * 60 * 1000
const READY_CHECK_MS = 60 * 1000

export const register: Register = on => {
	on('session.start', async ($, e, next) => {
		void $.ui.open(OPEN)
		// A reload forgets when the colour last changed; the hour starts again.
		if (changedAtMs === 0) changedAtMs = await $.clock.now()
		$.clock.every(READY_CHECK_MS, () => {
			void (async () => {
				if ((await read($, status)) !== 'ready') return
				if ((await $.clock.now()) - changedAtMs >= READY_EXPIRES_MS) await set($, 'inactive')
			})()
		})
		return next(e)
	})

	// A prompt that starts a turn (none running) says where the turn came from.
	on('prompt.submit', async ($, e, next) => {
		const isPeer = PEER_ORIGINS.includes(e.origin.kind)
		// Another session answered: one handover fewer to wait on.
		if (isPeer && pendingHandovers > 0) pendingHandovers--
		if (e.turnId === undefined) {
			isPeerTurnWhileInactive = isPeer && (await read($, status)) === 'inactive'
		}
		return next(e)
	})

	on('turn.start', async ($, e, next) => {
		if (e.agentId === undefined) {
			isWaitingOnBackground = false
			isLeftForReview = false
			didPush = false
			wasDenied = false
			hitUsageLimit = false
			if (!isPeerTurnWhileInactive) await set($, 'working')
		}
		return next(e)
	})

	// The end of a main-loop turn; lists the background work still in flight.
	on('classic.Stop', async ($, e, next) => {
		const tasks = e.background_tasks ?? []
		isWaitingOnBackground = tasks.some(isSomethingToWaitOn)
		isLeftForReview = tasks.some(isLeftOpen)
		if (isWaitingOnBackground && (await read($, status)) === 'ready') await set($, 'waiting')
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

	// A tool call the permission check refused.
	on('classic.PermissionDenied', async ($, e, next) => {
		wasDenied = true
		return next(e)
	})

	on('tool.call', async ($, e, next) => {
		if (e.tool === 'AskUserQuestion') await set($, 'question')
		if (e.tool === 'Bash' || e.tool === 'PowerShell') {
			if (PUSH_COMMAND.test(String(e.command ?? ''))) didPush = true
		}
		if (e.tool === 'Skill' && e.skill === 'push') didPush = true
		const ran = await next(e)
		if (e.tool === 'SendMessage') {
			const sent = e as unknown as { to?: unknown; message?: unknown }
			const message = String(sent.message ?? '')
			if (message !== '' && sent.to !== 'main' && !NO_REPLY.test(message)) pendingHandovers++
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
		const isBlocked = wasDenied || SAYS_BLOCKED.test(e.answer)
		if (hitUsageLimit) await set($, 'usage')
		else if (e.reason === 'error' || e.reason === 'refusal') await set($, 'error')
		else if (isBlocked) await set($, 'blocked')
		// A question still wins over testing: it waits on an answer.
		else if (endsWithQuestion(e.answer)) await set($, 'question')
		else if (asksForTesting) await set($, 'testing')
		// A reply to another session is not news for you.
		else if (isPeerTurn) await set($, 'inactive')
		else if (pendingHandovers > 0) await set($, 'handover')
		else if (isWaitingOnBackground) await set($, 'waiting')
		else if (isLeftForReview) await set($, 'review')
		else await set($, didPush ? 'inactive' : 'ready')
		return next(e)
	})

	// Your own /compact closes the chat's work: nothing left to read.
	on('session.compact', { trigger: 'manual' }, async ($, e, next) => {
		const compacted = await next(e)
		if (e.agentId === undefined && compacted.skip === undefined) await set($, 'inactive')
		return compacted
	})

	// Above the prompt the colour fills the strip; docked beside the chat it is
	// one short block at the top, so the tall column stays blank.
	on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
		const elements = $.ui.resolve(e)
		const { Box, Text, Button } = elements
		const current = await read($, status)
		const look = LOOK[current]
		const isInline = e.props.placement === 'inline'
		// States that only want to be seen carry a tick: pressing it says "seen",
		// and the strip goes quiet.
		const mute =
			current === 'ready' || current === 'review' || current === 'testing' ? (
				<Button key="mute" plain label={'✓'} onPress={() => void set($, 'inactive')} />
			) : undefined
		// The terminal has no drawing element; it keeps the plain coloured word.
		if ('Svg' in elements) {
			const { Svg } = elements
			// A redraw mid-pulse (a resize) pulses only for what is left of the 2 minutes.
			const elapsedSeconds = ((await $.clock.now()) - changedAtMs) / 1000
			const pulseSeconds = PULSING_STATES.includes(current)
				? Math.max(0, Math.round(PULSE_SECONDS - elapsedSeconds))
				: 0
			// In a column of its own beside the chat, or minimized into the rail
			// beside it, stand the strip upright.
			const isInRail = e.props.placement === 'widget' && (e.props.anchoredEdges?.length ?? 0) === 0
			if (e.props.placement === 'dock' || isInRail) {
				return (
					<Box flexDirection="column" alignItems="center">
						<Svg
							source={uprightStrip(look, pulseSeconds)}
							alt={look.label}
							width={STRIP_HEIGHT}
							height={uprightLength(look)}
							isInteractive={pulseSeconds > 0 ? true : undefined}
						/>
						{mute}
					</Box>
				)
			}
			return (
				<Box flexDirection="row" alignItems="center">
					<Box flexDirection="column" flexGrow={1}>
						<Svg
							source={hatchedStrip(look, pulseSeconds)}
							alt={look.label}
							height={STRIP_HEIGHT}
							isInteractive={pulseSeconds > 0 ? true : undefined}
						/>
					</Box>
					{mute}
				</Box>
			)
		}
		return (
			<Box flexDirection="row" justifyContent="center" backgroundColor={look.color} flexGrow={isInline ? 1 : 0}>
				<Text bold color="#202020" backgroundColor={look.color}>
					{look.label}
				</Text>
				{mute}
			</Box>
		)
	})
}
