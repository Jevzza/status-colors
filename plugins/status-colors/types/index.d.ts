export type Status =
	| 'working'
	| 'error'
	| 'usage'
	| 'blocked'
	| 'ready'
	| 'question'
	| 'waiting'
	| 'handover'
	| 'review'
	| 'testing'
	| 'inactive'

declare module 'claude-code' {
	interface PluginState {
		'status-colors': { status: Shaped<Status> }
	}
}
