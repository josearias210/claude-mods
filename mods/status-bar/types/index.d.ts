export type Snap = {
  model: string
  /** the model the last main-thread step asked for, as asked (an alias stays an alias) */
  askedModel?: string
  effort: string
  cacheUntil: number
  /** lifetime of the last cache write, in ms; absent in a snap stored before 0.4.1 */
  cacheTtl?: number
  now: number
  window: number
  percent: number | null
  fiveHour: { pct: number; resetsAt?: string } | null
  sevenDay: { pct: number; resetsAt?: string } | null
  startedAt: number
  tokens: number
  usd: number | null
  /** input tokens of the last main-thread response; absent before 0.5.0 */
  ctxTokens?: number | null
  /** token count at which auto-compaction runs, null when off; absent before 0.5.0 */
  compactAt?: number | null
  /** the near-limit warning was shown for this fill; cleared once it drops below */
  warned?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'status-bar': { snap: Snap }
  }
}
