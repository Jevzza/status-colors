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
// A word that starts with build, test or check counts too (build_app.py,
// `npm run build`, tests); `npm run dev` is a server and does not.
const BUILD_COMMAND =
	/\b(cargo|cmake|msbuild|ninja|make|gradle|dotnet|tsc|pytest|jest|vitest|build\w*|test\w*|check\w*|\w*train\w*|render\w*)\b/i
// A program launched to look at: a Windows .exe, a macOS app opened with
// `open`, or a Linux AppImage.
const LAUNCHED_PROGRAM = /\.exe\b|\bopen\s+(-a\s+)?\S+\.app\b|\.AppImage\b/i

type BackgroundTask = { type: string; status: string; command?: string; description: string }

// Each path in a command reduced to its file's own name, so a folder on the way
// to it ("build-cache/...") is not read as the command.
const withoutFolders = (command: string) => command.replace(/[^\s"']*[\\/]/g, '')

const isRunning = (task: BackgroundTask) => task.status === 'running' || task.status === 'pending'

// A command running tests, even when a build script runs them (build.py --test).
const TEST_COMMAND = /\b(pytest|jest|vitest|test\w*)\b/i
const COMPILE_COMMAND = /\b(cargo|cmake|msbuild|ninja|make|gradle|dotnet|tsc|build\w*|check\w*)\b/i

const kindOfWait = (task: BackgroundTask): WaitingOn => {
	if (task.type === 'subagent' || task.type === 'workflow') return 'Agent'
	if (task.type !== 'shell') return 'Background Task'
	const words = `${withoutFolders(task.command ?? '')} ${task.description}`
	if (TEST_COMMAND.test(words)) return 'Tests'
	if (COMPILE_COMMAND.test(words)) return 'Build'
	return 'Background Task'
}

const isSomethingToWaitOn = (task: BackgroundTask) => {
	if (!isRunning(task)) return false
	// A monitor is Claude watching for something to finish: always waiting.
	if (task.type === 'subagent' || task.type === 'workflow' || task.type === 'monitor') return true
	if (task.type === 'shell') return BUILD_COMMAND.test(`${withoutFolders(task.command ?? '')} ${task.description}`)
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

// The same stripe gets the same timing on every redraw, so a resize does not
// reshuffle it: a fixed scramble of its number, from 0 up to 1.
const scramble = (seed: number) => {
	const x = Math.sin(seed * 12.9898) * 43758.5453
	return x - Math.floor(x)
}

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
const stripe = (side: number, index: number, color: string, pulseSeconds: number, shimmers: Shimmer | undefined) => {
	const near = index * HATCH_PITCH
	const far = near + STRIPE_WIDTH
	const x = (at: number) => side * at
	const points = `${x(near)},0 ${x(far)},0 ${x(far + STRIP_HEIGHT)},${STRIP_HEIGHT} ${x(near + STRIP_HEIGHT)},${STRIP_HEIGHT}`
	// The outermost stripe of each wave lights first, the one by the word last.
	const delayMs = (PULSE_WAVE_LENGTH - 1 - (index % PULSE_WAVE_LENGTH)) * 90
	const pulse =
		pulseSeconds > 0
			? `<animate attributeName="fill-opacity" values="${HATCH_OPACITY};${PULSE_LIT_OPACITY};${HATCH_OPACITY}" keyTimes="0;0.12;0.3" calcMode="discrete" dur="1.5s" begin="${delayMs / 1000}s" end="${pulseSeconds}s" repeatCount="indefinite"/>`
			: shimmers
				? shimmer(side * 1000 + index, shimmers)
				: ''
	return `<polygon points="${points}" fill="${color}" fill-opacity="${HATCH_OPACITY}">${pulse}</polygon>`
}

const shimmer = (seed: number, look: Shimmer) => {
	if (scramble(seed) >= look.share) return ''
	const seconds = look.shortestSeconds + scramble(seed + 1) * (look.longestSeconds - look.shortestSeconds)
	const begin = scramble(seed + 2) * seconds
	return `<animate attributeName="fill-opacity" values="${HATCH_OPACITY};${look.litOpacity};${HATCH_OPACITY};${HATCH_OPACITY}" keyTimes="0;0.25;0.5;1" dur="${seconds.toFixed(2)}s" begin="${begin.toFixed(2)}s" repeatCount="indefinite"/>`
}

// Bold 11px monospace with 1.4px tracking runs about 8px a letter.
const plateWidthOf = (word: string) => word.length * 8 + 28

// The strip is three pictures side by side: the striped left and right, which
// stretch, and the word's plate between them at a fixed, even width. Text drawn
// inside one stretching picture landed on half pixels at some widths and display
// scalings, and blurred; in its own fixed-width piece it sits on whole pixels.
// Stripes run out from the strip's centre, as they did when it was one picture.
const BORDER = 1.5
const stripesOf = (look: Look, pulseSeconds: number, shimmers: Shimmer | undefined, centreX: string) => {
	let left = ''
	let right = ''
	for (let index = 0; index < STRIPES_PER_SIDE; index++) {
		left += stripe(-1, index, look.color, pulseSeconds, shimmers)
		right += stripe(1, index, look.color, pulseSeconds, shimmers)
	}
	return (
		`<svg x="${centreX}" y="0" overflow="visible">` +
		`<defs><clipPath id="left"><rect x="-2000" width="2000" height="${STRIP_HEIGHT}"/></clipPath>` +
		`<clipPath id="right"><rect width="2000" height="${STRIP_HEIGHT}"/></clipPath></defs>` +
		`<g clip-path="url(#left)">${left}</g><g clip-path="url(#right)">${right}</g></svg>`
	)
}
const edges = (color: string, sides: { left?: boolean; right?: boolean }) =>
	`<rect width="100%" height="${BORDER}" fill="${color}"/>` +
	`<rect y="${STRIP_HEIGHT - BORDER}" width="100%" height="${BORDER}" fill="${color}"/>` +
	(sides.left ? `<rect width="${BORDER}" height="${STRIP_HEIGHT}" fill="${color}"/>` : '') +
	(sides.right ? `<svg x="100%" overflow="visible"><rect x="${-BORDER}" width="${BORDER}" height="${STRIP_HEIGHT}" fill="${color}"/></svg>` : '')
const piece = (width: string, body: string) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${STRIP_HEIGHT}">${body}</svg>`

// `side` -1 is the left piece, 1 the right.
const sideOfStrip = (look: Look, side: number, pulseSeconds: number, shimmers: Shimmer | undefined) => {
	const halfPlate = plateWidthOf(look.label.toUpperCase()) / 2
	return piece(
		'100%',
		`<rect width="100%" height="${STRIP_HEIGHT}" fill="${darken(look.color, 0.85)}"/>` +
			(side < 0
				? `<svg x="100%" overflow="visible"><g transform="translate(${halfPlate} 0)">${stripesOf(look, pulseSeconds, shimmers, '0')}</g></svg>`
				: stripesOf(look, pulseSeconds, shimmers, `${-halfPlate}`)) +
			edges(look.color, side < 0 ? { left: true } : { right: true }),
	)
}

const middleOfStrip = (look: Look, pulseSeconds: number, shimmers: Shimmer | undefined) => {
	const word = look.label.toUpperCase()
	const plateWidth = plateWidthOf(word)
	const ground = darken(look.color, 0.85)
	return piece(
		`${plateWidth}`,
		`<rect width="100%" height="${STRIP_HEIGHT}" fill="${ground}"/>` +
			stripesOf(look, pulseSeconds, shimmers, `${plateWidth / 2}`) +
			`<rect y="3" width="${plateWidth}" height="${STRIP_HEIGHT - 6}" fill="${ground}"/>` +
			edges(look.color, {}) +
			`<text x="${plateWidth / 2}" y="15" text-anchor="middle" font-family="Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4" fill="${look.wordColor ?? '#e6e6e6'}">${word}</text>`,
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
		// A scheduled wake-up (ScheduleWakeup, /loop) means the session comes back by itself.
		isWaitingOnBackground = tasks.some(isSomethingToWaitOn) || (e.session_crons ?? []).length > 0
		isLeftForReview = tasks.some(isLeftOpen)
		if (isWaitingOnBackground) {
			const kinds = tasks.filter(isSomethingToWaitOn).map(kindOfWait)
			await update($, waitingOn, () => WAITING_ON.find((kind) => kinds.includes(kind)) ?? 'Background Task')
		}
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
		const isBlocked = wasDenied || SAYS_BLOCKED.test(e.answer)
		if (hitUsageLimit) await set($, 'usage')
		else if (e.reason === 'error' || e.reason === 'refusal') await set($, 'error')
		// A question wins over blocked and testing: it waits on an answer.
		else if (endsWithQuestion(e.answer)) await set($, 'question')
		else if (isBlocked) await set($, 'blocked')
		else if (asksForTesting) await set($, 'testing')
		// A reply to another session is not news for you.
		else if (isPeerTurn) await set($, 'inactive')
		else if (isWaitingOnSession(await $.clock.now())) await set($, 'handover')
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

	// The strip sits in the row directly above the message box, never in a
	// column of its own; a survey there takes the row while it asks.
	on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
		if (e.props.hasSurvey) return next(e)
		const elements = $.ui.resolve(e)
		const { Box, Text, Button } = elements
		const current = await read($, status)
		const look = current === 'waiting' ? { ...LOOK.waiting, label: `Waiting on ${await read($, waitingOn)}` } : LOOK[current]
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
			const strip = (isAnimated: boolean) => {
				const animated = isAnimated && (pulseSeconds > 0 || shimmers !== undefined) ? true : undefined
				return (
					<Box flexDirection="row" flexWrap="nowrap" flexGrow={1} flexShrink={1} minWidth={0}>
						<Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
							<Svg source={sideOfStrip(look, -1, pulseSeconds, shimmers)} alt={look.label} height={STRIP_HEIGHT} isInteractive={animated} />
						</Box>
						<Svg source={middleOfStrip(look, pulseSeconds, shimmers)} alt=" " width={plateWidthOf(look.label.toUpperCase())} height={STRIP_HEIGHT} isInteractive={animated} />
						<Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
							<Svg source={sideOfStrip(look, 1, pulseSeconds, shimmers)} alt=" " height={STRIP_HEIGHT} isInteractive={animated} />
						</Box>
					</Box>
				)
			}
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
				<Box flexDirection="row" flexWrap="nowrap" alignItems="center">
					{strip(true)}
					{isPressable ? <Button key="seen" plain label={'✓'} onPress={markSeen} /> : undefined}
				</Box>
			)
		}
		const word = (
			<Text bold color="#202020" backgroundColor={look.color}>
				{look.label}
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
