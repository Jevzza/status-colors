export type Status =
	| 'working'
	| 'error'
	| 'usage'
	| 'blocked'
	| 'ready'
	| 'question'
	| 'waiting'
	| 'handover'
	| 'scheduled'
	| 'review'
	| 'testing'
	| 'inactive'

declare module 'claude-code' {
	interface PluginState {
		'status-colors': {
			status: Shaped<Status>
			waitingOn: Shaped<'Build' | 'Tests' | 'Agent' | 'Background Task'>
			// The job the purple strip counts, as shown at its right; '' for none.
			waitingFor: Shaped<string>
			// When the session's next scheduled run is due, in ms since 1970; 0 when unknown.
			nextRunAt: Shaped<number>
			// Bumped once a second while Waiting on Schedule, so the countdown redraws.
			tick: Shaped<number>
			// Windows scheduled tasks this session created, by name.
			windowsTasks: Shaped<readonly string[]>
			// When Claude last finished a message without the colour changing, in ms since 1970.
			rippleAt: Shaped<number>
		}
	}
}
