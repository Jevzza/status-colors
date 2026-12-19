import { expect, test } from 'claude-code/testing'

const ROW = {
	plugin: 'status-colors',
	component: 'AbovePrompt',
	props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 1 }, view: {} },
} as const

test('a new session starts Inactive, with nothing to mark seen', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

	for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
		const ui = await $.ui.mount({ ...ROW, surface })
		expect(await ui.find({ key: 'seen' })).toBeUndefined()
		await ui.unmount()
	}
})

test('the Ready strip sits above the message box on every app', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.complete', () => ({ text: '' }))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await $.turn.complete({ answer: 'Done.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })

	for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
		const ui = await $.ui.mount({ ...ROW, surface })
		expect(await ui.find({ key: 'seen' })).toBeTruthy()
		await ui.unmount()
	}
})

test('pressing a Ready strip turns it Inactive', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.complete', () => ({ text: '' }))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await $.turn.complete({ answer: 'Done.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })

	for (const surface of ['desktop'] as const) {
		const ui = await $.ui.mount({ ...ROW, surface })
		await ui.press({ key: 'seen' })
		expect(await ui.find({ key: 'seen' })).toBeUndefined()
		await ui.unmount()
	}
})

test('a survey takes the row while it asks', async ($, on) => {
	on('ui.render', ($, e) => {
		const { Text } = $.ui.resolve(e)
		return <Text>survey</Text>
	})
	const ui = await $.ui.mount({ ...ROW, props: { ...ROW.props, hasSurvey: true }, surface: 'desktop' })
	expect((await ui.find({ type: 'Text', text: /survey/ }))?.text).toBe('survey')
	await ui.unmount()
})

test('the purple strip names what it is waiting on', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const cases = [
		[{ type: 'shell', status: 'running', command: 'py build.py --mode dev', description: 'Build the app' }, 'Waiting on Build'],
		[{ type: 'shell', status: 'running', command: 'py build.py --test -p a', description: 'Run tests' }, 'Waiting on Tests'],
		[{ type: 'subagent', status: 'running', description: 'Look up a file' }, 'Waiting on Agent'],
		[{ type: 'shell', status: 'running', command: 'python -c "runpy conductor.ab nightly 0"', description: 'Run nightly retrain at low priority' }, 'Waiting on Background Task'],
		[{ type: 'monitor', status: 'running', description: 'Watch the log' }, 'Waiting on Background Task'],
	] as const
	let turn = 0
	for (const [task, label] of cases) {
		turn += 1
		await ($ as any).classic.Stop({ background_tasks: [task], session_crons: [] })
		await $.turn.complete({ answer: 'Started it.', reason: 'answer', durationMs: 1, isAborted: false, turnId: `t${turn}` })
		const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
		expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe(label)
		await ui.unmount()
	}
})

test('a page kept up to date for a published artifact is not waited on', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const watcher = { type: 'monitor', status: 'running', description: 'live updates for artifact https://claude.ai/artifact/Md3EPwgKyct5Pkr3SoMsvb (re-armed on session resume)' }
	await ($ as any).classic.Stop({ background_tasks: [watcher, watcher], session_crons: [] })
	await $.turn.complete({ answer: 'Done.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Ready')
	await ui.unmount()
})

test('the purple strip names the job on a second line under the word, and how many more', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const tasks = [
		{ type: 'monitor', status: 'running', description: 'Watch <render>' },
		{ type: 'shell', status: 'running', command: 'python train.py', description: 'Train pass 18' },
		{ type: 'shell', status: 'running', command: 'python -m server 8768', description: 'Review server' },
	]
	await ($ as any).classic.Stop({ background_tasks: tasks, session_crons: [] })
	await $.turn.complete({ answer: 'Started it.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const strip = await ui.find({ type: 'Svg' })
	const source = String(strip?.props?.source)
	expect(strip?.props?.height).toBe(44)
	expect(source).toContain('>WAITING ON BACKGROUND TASK</text>')
	expect(source).toContain('>Watch &lt;render&gt; +1</text>')
	expect(source.indexOf('WAITING ON BACKGROUND TASK')).toBeLessThan(source.indexOf('Watch &lt;'))
	await ui.unmount()
})

test('a long job description or a program name never shows: the strip keeps one line', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const tasks = [{ type: 'shell', status: 'running', command: 'python strip_test.py', description: 'Run the picture and render checks for every strip' }]
	await ($ as any).classic.Stop({ background_tasks: tasks, session_crons: [] })
	await $.turn.complete({ answer: 'Started it.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const source = String((await ui.find({ type: 'Svg' }))?.props?.source)
	expect(source).toContain('>WAITING ON TESTS</text>')
	expect(source).not.toContain('strip_test.py')
	expect(source).not.toContain('Run the picture')
	await ui.unmount()
})

test('another session waking an Inactive session that starts an agent shows Waiting on Agent', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('prompt.submit', (_, e) => ({ text: e.text }))
	on('turn.start', (_, e) => ({ turnId: e.turnId }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).prompt.submit({ text: 'Overseer: look into this.', origin: { kind: 'peer' } })
	await ($ as any).turn.start({ turnId: 't1' })
	await ($ as any).classic.Stop({ background_tasks: [{ type: 'workflow', status: 'running', description: 'Review' }], session_crons: [] })
	await $.turn.complete({ answer: 'Started it.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Waiting on Agent')
	await ui.unmount()
})

test('a refused tool call alone does not show Blocked; saying it cannot go on does', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.start', (_, e) => ({ turnId: e.turnId }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.PermissionDenied', () => ({}))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	await ($ as any).classic.PermissionDenied({ tool_name: 'Bash' })
	await $.turn.complete({ answer: 'Done, used new file names instead.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	let ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Ready')
	await ui.unmount()
	await ($ as any).turn.start({ turnId: 't2' })
	await $.turn.complete({ answer: 'I cannot continue until you sign in.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't2' })
	ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Blocked')
	await ui.unmount()
})

test('a session with only a scheduled run to come waits on it, counting down', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.start', (_, e) => ({ turnId: e.turnId }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const crons = [{ id: 'c1', schedule: '*/5 * * * *', recurring: true, prompt: 'check the build' }]
	await ($ as any).turn.start({ turnId: 't1' })
	await ($ as any).classic.Stop({ background_tasks: [], session_crons: crons })
	await $.turn.complete({ answer: 'I will check again in five minutes.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	let ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const strip = await ui.find({ type: 'Svg' })
	expect(strip?.props?.alt).toBe('Waiting on Schedule')
	expect(String(strip?.props?.source)).toContain('>4:59</text>')
	await ui.unmount()
	// Something running in the background as well: that is what it waits on.
	await ($ as any).turn.start({ turnId: 't2' })
	await ($ as any).classic.Stop({ background_tasks: [{ type: 'subagent', status: 'running', description: 'Look' }], session_crons: crons })
	await $.turn.complete({ answer: 'Started it.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't2' })
	ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Waiting on Agent')
	await ui.unmount()
})

test('a Windows scheduled task the session created is counted down to, over a watcher left running', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.start', (_, e) => ({ turnId: e.turnId }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
	on('tool.call', () => ({ result: {} }) as any)
	on('process.run', () => ({ value: { exitCode: 0, stdout: 'ConductorPass5|1970-01-01T00:20:00Z\r\n', stderr: '' } }) as any)
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	await $.tool.call({ tool: 'Bash', command: 'schtasks //create //tn ConductorPass5 //sc once //st 00:15 //tr "bash pass5.sh"' })
	await ($ as any).classic.Stop({ background_tasks: [{ type: 'shell', status: 'running', command: 'bash watch_chain.sh 120', description: 'Watch overnight chain for milestones' }], session_crons: [] })
	await $.turn.complete({ answer: 'It starts at 00:15.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const strip = await ui.find({ type: 'Svg' })
	expect(strip?.props?.alt).toBe('Waiting on Schedule')
	expect(String(strip?.props?.source)).toContain('>19:59</text>')
	await ui.unmount()
})

const BASE = ($: any, on: any) => {
	on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
	on('turn.complete', () => ({ text: '' }))
	on('classic.Stop', () => ({}))
}
const altOf = async ($: any) => {
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const strip = await ui.find({ type: 'Svg' })
	await ui.unmount()
	return strip?.props
}

test('a refused push leaves the strip Ready; one that went through turns it Inactive', async ($, on) => {
	BASE($, on)
	let pushText = ' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs'
	on('tool.call', () => ({ result: {}, text: pushText }) as any)
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	await $.tool.call({ tool: 'Bash', command: 'git push origin main 2>&1 | tail -3' })
	await $.turn.complete({ answer: 'Pushed.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	expect((await altOf($))?.alt).toBe('Ready')
	pushText = 'To github.com:a/b.git\n   1234567..89abcde  main -> main'
	await ($ as any).turn.start({ turnId: 't2' })
	await $.tool.call({ tool: 'Bash', command: 'git push origin main' })
	await $.turn.complete({ answer: 'Pushed.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't2' })
	expect((await altOf($))?.alt).toBe('Inactive')
})

test('Windows not answering keeps the session waiting on its scheduled task', async ($, on) => {
	BASE($, on)
	on('tool.call', () => ({ result: {} }) as any)
	let answers = true
	on('process.run', (() => {
		if (!answers) throw new Error('timed out')
		return { value: { exitCode: 0, stdout: 'Nightly|1970-01-01T00:20:00Z\r\n', stderr: '' } }
	}) as any)
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	await $.tool.call({ tool: 'Bash', command: 'schtasks //create //tn Nightly //sc daily //st 00:20 //tr "bash n.sh"' })
	answers = false
	await ($ as any).classic.Stop({ background_tasks: [], session_crons: [] })
	await $.turn.complete({ answer: 'It runs tonight.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	expect((await altOf($))?.alt).toBe('Waiting on Schedule')
	answers = true
	await ($ as any).turn.start({ turnId: 't2' })
	await ($ as any).classic.Stop({ background_tasks: [], session_crons: [] })
	await $.turn.complete({ answer: 'Still on.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't2' })
	const props = await altOf($)
	expect(props?.alt).toBe('Waiting on Schedule')
	expect(String(props?.source)).toContain('>19:59</text>')
})

test('a schedule with Sunday written as 7 is counted down to', async ($, on) => {
	BASE($, on)
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	await ($ as any).classic.Stop({ background_tasks: [], session_crons: [{ id: 'c1', schedule: '0 9 * * 5-7', recurring: true, prompt: 'x' }] })
	await $.turn.complete({ answer: 'Set for Friday to Sunday.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	const props = await altOf($)
	expect(props?.alt).toBe('Waiting on Schedule')
	expect(String(props?.source)).toMatch(/>\d+:\d\d:\d\d<\/text>/)
})

test('a reply that got past something that blocked it is not Blocked', async ($, on) => {
	BASE($, on)
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	await $.turn.complete({ answer: 'The deploy was blocked by a stale lock, which I removed. It is live.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
	expect((await altOf($))?.alt).toBe('Ready')
	await ($ as any).turn.start({ turnId: 't2' })
	await $.turn.complete({ answer: "I'm blocked on the sign-in.", reason: 'answer', durationMs: 1, isAborted: false, turnId: 't2' })
	expect((await altOf($))?.alt).toBe('Blocked')
})

test('a background job is judged by its command before its description', async ($, on) => {
	BASE($, on)
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const cases = [
		[{ type: 'shell', status: 'running', command: 'npm run dev', description: 'Start dev server to test login' }, 'Ready'],
		[{ type: 'shell', status: 'running', command: 'tail -f server.log', description: 'Check server logs' }, 'Ready'],
		[{ type: 'shell', status: 'running', command: 'cargo build', description: 'Check it compiles' }, 'Waiting on Build'],
	] as const
	let turn = 0
	for (const [task, label] of cases) {
		turn += 1
		await ($ as any).turn.start({ turnId: `t${turn}` })
		await ($ as any).classic.Stop({ background_tasks: [task], session_crons: [] })
		await $.turn.complete({ answer: 'Started it.', reason: 'answer', durationMs: 1, isAborted: false, turnId: `t${turn}` })
		expect((await altOf($))?.alt).toBe(label)
	}
})

test('whole words only: a build, test, check, training or render counts, its look-alikes and git do not', async ($, on) => {
	BASE($, on)
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const shell = (command: string, description = 'Run it') => ({ type: 'shell', status: 'running', command, description })
	const cases = [
		[shell('py build_shell.py --mode dev'), 'Waiting on Build'],
		[shell('npm run build'), 'Waiting on Build'],
		[shell('cargo check -p a'), 'Waiting on Build'],
		[shell('py build.py --check'), 'Waiting on Build'],
		[shell('pytest -q'), 'Waiting on Tests'],
		[shell('python strip_test.py'), 'Waiting on Tests'],
		[shell('python train_net.py'), 'Waiting on Background Task'],
		[shell('blender -b scene.blend --render-anim'), 'Waiting on Background Task'],
		[shell('git checkout main'), 'Ready'],
		[shell('cd repo && git pull', 'Check out the latest'), 'Ready'],
		[shell('sha256sum big.zip', 'checksum the download'), 'Ready'],
		[shell('python solve.py', 'Solve the constraint system'), 'Ready'],
		[shell('python make_page.py', 'Write the testimonials page'), 'Ready'],
		[shell('python page.py', 'Make the release page'), 'Ready'],
		[shell('cd app && make -j8'), 'Waiting on Build'],
		[shell('npx tsc --noEmit'), 'Waiting on Build'],
	] as const
	let turn = 0
	for (const [task, label] of cases) {
		turn += 1
		await ($ as any).turn.start({ turnId: `t${turn}` })
		await ($ as any).classic.Stop({ background_tasks: [task], session_crons: [] })
		await $.turn.complete({ answer: 'Started it.', reason: 'answer', durationMs: 1, isAborted: false, turnId: `t${turn}` })
		expect(`${task.command} -> ${(await altOf($))?.alt}`).toBe(`${task.command} -> ${label}`)
	}
})

test('every session is asked for short background job labels, in one short line', async ($, on) => {
	on('prompt.compose', () => ({ sections: [] }))
	const { sections } = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [], tools: [], outputStyle: null, traits: [] })
	const asked = sections.find((section) => section.id === 'status-colors:short-labels')
	expect(asked?.text).toContain('16 letters or fewer')
	expect(asked?.text.length ?? 0).toBeLessThan(120)
})

test('each message Claude finishes shutters the strip once, each stripe at its own moment, over its glow, without changing colour', async ($, on) => {
	let now = 1000
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: now }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.start', (_, e) => ({ turnId: e.turnId }))
	on('turn.step', async function* (_, e) {
		return { turnId: e.turnId, index: e.index, answer: 'Done.', toolUses: [] } as any
	})
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	now = 5000
	const stream = ($ as any).turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 })
	for await (const _ of stream) {
	}
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const svg = await ui.find({ type: 'Svg' })
	const source = String(svg?.props?.source)
	expect(svg?.props?.alt).toBe('Working')
	expect(source.length).toBeLessThan(131072)
	expect(source).not.toContain('attributeName="fill" ')
	const shutters = source.match(/fill-opacity="0"><animate attributeName="fill-opacity" [^>]*\/>/g) ?? []
	expect(shutters.length).toBeGreaterThan(10)
	expect(shutters.every((one) => one.includes('dur="1.6s" begin="') && !one.includes('discrete'))).toBe(true)
	expect(new Set(shutters.map((one) => one.match(/begin="([^"]*)"/)?.[1])).size).toBeGreaterThan(10)
	// Each change starts as a near-instant switch and ends as a fade over a long step.
	const times = (shutters[0]?.match(/keyTimes="([^"]*)"/)?.[1] ?? '').split(';').map(Number)
	expect(times[0]).toBe(0)
	expect(times[times.length - 1]).toBe(1)
	expect((times[1] ?? 1) - (times[0] ?? 0)).toBeLessThan(0.01)
	expect((times[times.length - 1] ?? 0) - (times[times.length - 2] ?? 0)).toBeGreaterThan(0.2)
	const levels = shutters.flatMap((one) => (one.match(/values="([^"]*)"/)?.[1] ?? '').split(';').map(Number))
	expect(levels.every((level) => level >= 0 && level <= 1)).toBe(true)
	expect(Math.max(...levels)).toBeGreaterThan(0.5)
	// A stripe already glowing brighter than the shutter keeps its glow there.
	expect(new Set(shutters.map((one) => one.match(/values="([^"]*)"/)?.[1])).size).toBeGreaterThan(1)
	await ui.unmount()
	now = 60000
	const later = await $.ui.mount({ ...ROW, surface: 'desktop' })
	expect(String((await later.find({ type: 'Svg' }))?.props?.source)).not.toContain('dur="1.6s"')
	await later.unmount()
})

test('a change of state flickers each stripe from the old colour into the new one, each at its own moment', async ($, on) => {
	let now = 1000
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: now }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.start', (_, e) => ({ turnId: e.turnId }))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	const before = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const oldSource = String((await before.find({ type: 'Svg' }))?.props?.source)
	expect(oldSource).not.toContain('attributeName="fill" ')
	const oldColour = oldSource.match(/stroke="(#[0-9a-fA-F]{6})"/)?.[1]
	await before.unmount()
	now = 2000
	await ($ as any).turn.start({ turnId: 't1' })
	now = 2050
	const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
	const svg = await ui.find({ type: 'Svg' })
	const source = String(svg?.props?.source)
	expect(svg?.props?.alt).toBe('Working')
	expect(svg?.props?.isInteractive).toBe(true)
	expect(source.length).toBeLessThan(131072)
	const newColour = source.match(/stroke="(#[0-9a-fA-F]{6})"/)?.[1]
	expect(newColour).not.toBe(oldColour)
	const flickers = source.match(/<animate attributeName="fill" [^>]*\/>/g) ?? []
	expect(flickers.length).toBeGreaterThan(20)
	expect(source).toContain(`<g fill="${oldColour}"><animate attributeName="fill" values="${oldColour};${newColour};${newColour};${oldColour};`)
	expect(flickers.every((one) => one.includes(`;${newColour}" keyTimes=`) && !one.includes('discrete') && one.includes('dur="1s"') && one.includes('fill="freeze"'))).toBe(true)
	expect(new Set(flickers.map((one) => one.match(/begin="([^"]*)"/)?.[1])).size).toBeGreaterThan(20)
	await ui.unmount()
	now = 9000
	const later = await $.ui.mount({ ...ROW, surface: 'desktop' })
	expect(String((await later.find({ type: 'Svg' }))?.props?.source)).not.toContain('attributeName="fill" ')
	await later.unmount()
})

test('a new picture carries on the glow already playing instead of starting it again', async ($, on) => {
	let now = 1000
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: now }))
	on('clock.every', () => ({ value: undefined }))
	on('turn.start', (_, e) => ({ turnId: e.turnId }))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
	await ($ as any).turn.start({ turnId: 't1' })
	const glowBegins = async () => {
		const ui = await $.ui.mount({ ...ROW, surface: 'desktop' })
		const source = String((await ui.find({ type: 'Svg' }))?.props?.source)
		await ui.unmount()
		return [...source.matchAll(/keyTimes="0;0\.25;0\.5;1" dur="([\d.]+)s" begin="(-?[\d.]+)s"/g)].map((found) => ({ every: Number(found[1]), begin: Number(found[2]) }))
	}
	now = 10000
	const first = await glowBegins()
	now = 12500
	const second = await glowBegins()
	expect(first.length).toBeGreaterThan(20)
	expect(second.length).toBe(first.length)
	first.forEach((one, at) => {
		const other = second[at]!
		expect(one.begin).toBeLessThanOrEqual(0)
		// Drawn 2.5 s later, each glow starts 2.5 s further through, the same moment of its repeat.
		const drift = (((one.begin - 2.5 - other.begin) % one.every) + one.every) % one.every
		expect(Math.min(drift, one.every - drift)).toBeLessThan(0.02)
	})
})
