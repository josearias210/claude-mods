import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionUsage, TurnUsage } from 'claude-code'

import type { Snap } from '../types'

const initial: Snap = { model: '', effort: '', cacheUntil: 0, cacheTtl: 300_000, now: 0, window: 0, percent: null, fiveHour: null, sevenDay: null, startedAt: 0, tokens: 0, usd: null, ctxTokens: null, compactAt: null, warned: false }
const snap = atom({ plugin: 'status-bar', key: 'snap' } as const, initial)

const SKY = '#7dcfff'
const LILAC = '#bb9af7'
const GREEN = '#9ece6a'
const ORANGE = '#ff9e64'
const RED = '#f7768e'
const YELLOW = '#f1fa8c'
const BLUE = '#5f87ff'
const TEAL = '#73daca'
const MUTED = '#7f849c'

const FIVE_MIN = 300_000
const ONE_HOUR = 3_600_000
// the countdown needs the clock every second; the usage figures only every few
const USAGE_EVERY_TICKS = 15
// the near-limit warning comes this many tokens before auto-compaction
// (350k with the 400k threshold); without a threshold, at this fill
const WARN_MARGIN = 50_000
const WARN_FALLBACK = 350_000
const warnAt = (s: Snap) => (s.compactAt ? Math.max(0, s.compactAt - WARN_MARGIN) : WARN_FALLBACK)

const fmtTokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : `${Math.round(n / 1000)}k`

const fmtLeft = (ms: number) => {
  const sec = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

const fmtReset = (iso: string | undefined, now: number) => {
  if (!iso) return ''
  const min = Math.max(0, Math.round((Date.parse(iso) - now) / 60000))
  if (min >= 1440) return ` · ${Math.floor(min / 1440)}d${Math.floor((min % 1440) / 60)}h`
  if (min >= 60) return ` · ${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`
  return ` · ${min}m`
}

const fmtCount = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)

const fmtUsd = (usd: number) => (usd < 10 ? `$${usd.toFixed(2)}` : `$${usd.toFixed(1)}`)

const shortModel = (m: string) => m.replace(/^claude-/, '').replace(/-\d{8}$/, '')

type Figures = Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>

const sameWindow = (a: Snap['fiveHour'], b: Snap['fiveHour']) =>
  a === b || (a !== null && b !== null && a.pct === b.pct && a.resetsAt === b.resetsAt)

// the usage figures as the snap keeps them; s itself when nothing moved, so no redraw
const withFigures = (s: Snap, { context, rateLimits, cost }: Figures): Snap => {
  const pick = (k: string) => {
    const r = (rateLimits ?? []).find(x => x.kind === k)
    return r ? { pct: Math.round(r.percentUsed), resetsAt: r.resetsAt } : null
  }
  const next = {
    usd: cost ? cost.usd : null,
    ctxTokens: context.tokens ?? null,
    window: context.window,
    percent: context.percent ?? null,
    fiveHour: pick('five_hour'),
    sevenDay: pick('seven_day'),
  }
  const same =
    next.usd === s.usd &&
    next.ctxTokens === (s.ctxTokens ?? null) &&
    next.window === s.window &&
    next.percent === s.percent &&
    sameWindow(next.fiveHour, s.fiveHour) &&
    sameWindow(next.sevenDay, s.sevenDay)
  return same ? s : { ...s, ...next }
}

// /clear or a new process restarts the session's count: start tokens over with it
const withSession = (s: Snap, startedAt: number): Snap =>
  s.startedAt === startedAt ? s : { ...s, startedAt, tokens: 0 }

async function refresh($: EngineInterface) {
  const usage = await $.session.usage()
  await update($, snap, (s: Snap) => withFigures(withSession(s, usage.startedAt), usage))
}

// the auto-compaction threshold, as /context reads it; summary estimates locally, no request
async function refreshThreshold($: EngineInterface) {
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const b = context.breakdown
  const compactAt = b && b.isAutoCompactEnabled ? (b.autoCompactThreshold ?? null) : null
  await update($, snap, (s: Snap) => (s.compactAt === compactAt ? s : { ...s, compactAt }))
}

// one dialog when the context first passes the warning line; again only after it drops below
async function warnIfNear($: EngineInterface) {
  const s = await read($, snap)
  const used = s.ctxTokens ?? 0
  if (used < warnAt(s)) {
    if (s.warned) await update($, snap, (x: Snap) => ({ ...x, warned: false }))
    return
  }
  if (s.warned) return
  await update($, snap, (x: Snap) => ({ ...x, warned: true }))
  const limit = s.compactAt ? `; se compacta en ${fmtTokens(s.compactAt)}` : ''
  const answer = await $.ui
    .ask(`Contexto en ${fmtTokens(used)}${limit}. Estás cerca del límite: ¿seguir o compactar ya?`, {
      header: 'Contexto',
      options: ['Seguir', 'Compactar ahora'],
    })
    .catch(() => 'Seguir')
  if (answer !== 'Compactar ahora') return
  await $.session.compact().catch(() => $.ui.toast('No se pudo compactar ahora: escribe /compact al terminar el turno'))
}

async function tick($: EngineInterface) {
  const now = await $.clock.now()
  await update($, snap, (s: Snap) => ({ ...s, now }))
}

async function addTokens($: EngineInterface, u: TurnUsage | null | undefined) {
  if (!u) return
  const n = u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
  // read startedAt first: a step right after /clear belongs to the new session's count
  const { startedAt } = await $.session.usage()
  await update($, snap, (s: Snap) => {
    const cur = withSession(s, startedAt)
    return { ...cur, tokens: cur.tokens + n }
  })
}

// how long the cache lives after this response: a write names its lifetime;
// a response that only read the cache keeps the lifetime last written
const ttlOf = (u: TurnUsage, prev: number) => {
  if ((u.ephemeral_1h_input_tokens ?? 0) > 0) return ONE_HOUR
  if ((u.ephemeral_5m_input_tokens ?? 0) > 0 || u.cache_creation_input_tokens > 0) return FIVE_MIN
  return prev
}

let timer: { cancel: () => void } | undefined

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    $.ui.status(undefined)
    timer?.cancel()
    let ticks = 0
    timer = $.clock.every(1000, async () => {
      await tick($)
      if (++ticks % USAGE_EVERY_TICKS === 0) await refresh($)
    })
    await tick($)
    await refresh($)
    await refreshThreshold($).catch(() => undefined)
    return next(e)
  })

  // auto-compaction always asks first; /compact and a plugin's call are already a choice
  on('session.compact', { trigger: 'auto' }, async ($, e, next) => {
    if (e.agentId) return next(e)
    const s = await read($, snap)
    const used = s.ctxTokens ? ` (${fmtTokens(s.ctxTokens)})` : ''
    const answer = await $.ui
      .ask(`El contexto${used} llegó al límite de auto-compactación. ¿Compactar ahora?`, {
        header: 'Compactar',
        options: ['Compactar', 'No compactar'],
      })
      // dismissed or nobody to ask: compact, as the engine would
      .catch(() => 'Compactar')
    if (answer === 'No compactar') return { skip: 'el usuario prefirió no compactar' }
    const res = await next(e)
    await update($, snap, (x: Snap) => ({ ...x, warned: false })).catch(() => undefined)
    return res
  }).catch(($, e, next) => next(e))

  // the engine pushes new figures after each turn and when a quota window moves
  on('session.measure', async ($, e, next) => {
    await update($, snap, (s: Snap) => withFigures(s, e))
    const res = await next(e)
    await warnIfNear($)
    return res
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) {
      const res = yield* next(e)
      await addTokens($, res.usage)
      return res
    }
    const sentAt = await $.clock.now()
    await update($, snap, (s: Snap) => ({
      ...s,
      model: e.model,
      effort: e.effort === undefined ? '' : String(e.effort),
      // another model does not share the cache: the countdown starts over
      askedModel: e.model,
      cacheUntil: s.askedModel && e.model !== s.askedModel ? 0 : s.cacheUntil,
    }))
    const res = yield* next(e)
    const u = res.usage
    if (u) {
      const touched = u.cache_read_input_tokens > 0 || u.cache_creation_input_tokens > 0
      await update($, snap, (s: Snap) => {
        const ttl = ttlOf(u, s.cacheTtl ?? FIVE_MIN)
        return {
          ...s,
          model: u.model || s.model,
          cacheTtl: ttl,
          cacheUntil: touched ? sentAt + ttl : s.cacheUntil,
        }
      })
    }
    await addTokens($, u)
    await refresh($)
    await refreshThreshold($).catch(() => undefined)
    return res
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const s = await read($, snap)
    const { Box, Text } = $.ui.resolve(e)

    const left = s.cacheUntil - s.now
    const cacheText = s.cacheUntil === 0 ? '--' : left <= 0 ? 'expired' : fmtLeft(left)

    const free = s.percent === null ? null : Math.max(0, 100 - s.percent)

    return (
      <Box>
        {await next(e)}<Text> </Text>
        <Text color={SKY}>◆ {s.model ? shortModel(s.model) : 'model'}</Text>
        <Text color={MUTED}> │ </Text>
        <Text color={LILAC}>✦ {s.effort || 'n/a'}</Text>
        <Text color={MUTED}> │ </Text>
        <Text color={GREEN}>◷ cache {cacheText}</Text>
        <Text color={MUTED}> │ </Text>
        <Text color={ORANGE}>
          ▤ {s.window ? fmtTokens(s.window) : '--'}
          {free === null ? '' : ` · ${free}% left`}
        </Text>
        {s.compactAt ? <Text color={MUTED}> │ </Text> : null}
        {s.compactAt ? (
          <Text color={(s.ctxTokens ?? 0) >= warnAt(s) ? RED : ORANGE}>
            ⇲ {s.ctxTokens ? fmtTokens(s.ctxTokens) : '--'}/{fmtTokens(s.compactAt)}
          </Text>
        ) : null}
        {s.fiveHour ? <Text color={MUTED}> │ </Text> : null}
        {s.fiveHour ? (
          <Text color={RED}>
            ⏱ 5h {s.fiveHour.pct}%{fmtReset(s.fiveHour.resetsAt, s.now)}
          </Text>
        ) : null}
        {s.sevenDay ? <Text color={MUTED}> │ </Text> : null}
        {s.sevenDay ? (
          <Text color={YELLOW}>
            ▦ 7d {s.sevenDay.pct}%{fmtReset(s.sevenDay.resetsAt, s.now)}
          </Text>
        ) : null}
        <Text color={MUTED}> │ </Text>
        <Text color={TEAL}>
          ⛁ {fmtCount(s.tokens)} tok
          {s.usd === null ? '' : ` · ~${fmtUsd(s.usd)}`}
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const { Box, Text } = $.ui.resolve(e)
    const hint = e.props.hint
    if (!hint) return next(e)

    const cut = hint.indexOf(' (')
    const mode = cut > 0 ? hint.slice(0, cut) : hint
    const rest = cut > 0 ? hint.slice(cut) : ''

    return (
      <Box>
        <Text color={BLUE}>{mode}</Text>
        <Text color={MUTED}>{rest}</Text>
      </Box>
    )
  })
}
