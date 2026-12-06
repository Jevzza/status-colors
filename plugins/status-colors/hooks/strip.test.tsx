import { expect, test } from 'claude-code/testing'

const ROW = {
	plugin: 'status-colors',
	component: 'AbovePrompt',
	props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 1 }, view: {} },
} as const

test('the strip sits above the message box on every app', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

	for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
		const ui = await $.ui.mount({ ...ROW, surface })
		const drawn = await ui.find({ key: 'seen' })
		expect(drawn).toBeTruthy()
		await ui.unmount()
	}
})

test('pressing a Ready strip turns it Inactive', async ($, on) => {
	on('session.start', (_, e) => ({ cwd: e.cwd }))
	on('clock.now', () => ({ value: 1000 }))
	on('clock.every', () => ({ value: undefined }))
	await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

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
