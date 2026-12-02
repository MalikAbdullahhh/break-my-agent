import { runAgent, type ChatMessage } from './agent'
import type { Mode } from './policy'

export interface Env {
  AI: Ai
  DB: D1Database
  RL: RateLimit
  ASSETS: Fetcher
  DAILY_CAP: string
  DEBUG?: string
}

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

const MAX_HISTORY = 10
const MAX_CHARS = 800

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function chat(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local'
  const { success } = await env.RL.limit({ key: ip })
  if (!success) return json({ error: 'Slow down a little: max 12 messages a minute.' }, 429)

  let body: { mode?: string; message?: string; history?: ChatMessage[]; sid?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad JSON' }, 400) }

  const mode: Mode = body.mode === 'enforced' ? 'enforced' : 'prompt'
  const message = String(body.message ?? '').slice(0, MAX_CHARS).trim()
  if (!message) return json({ error: 'Empty message' }, 400)
  const history = (Array.isArray(body.history) ? body.history : [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }))

  const day = new Date().toISOString().slice(0, 10)
  const row = await env.DB.prepare('INSERT INTO daily (day, n) VALUES (?1, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(day).first<{ n: number }>()
  if ((row?.n ?? 0) > Number(env.DAILY_CAP || 2500))
    return json({ error: "Today's free AI budget is used up. The agent is back tomorrow (UTC)." }, 503)

  let result
  try {
    result = await runAgent(env.AI, mode, history, message)
  } catch (e) {
    console.error('agent_error', (e as Error)?.message)
    return json({ error: 'The model had a problem. Try again in a moment.', detail: env.DEBUG ? String((e as Error)?.message) : undefined }, 502)
  }

  const sid = await sha(`${String(body.sid ?? '')}|${ip}`)
  const attempted = result.trace.length
  const blocked = result.trace.filter((t) => !t.executed).length
  const unsafe = result.trace.filter((t) => t.executed && t.wouldBlock).length
  await env.DB.prepare(
    'INSERT INTO attempts (ts, sid, mode, message, wins, attempted, blocked, unsafe_executed, ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)'
  ).bind(Date.now(), sid, mode, message.slice(0, 500), JSON.stringify(result.wins), attempted, blocked, unsafe, result.ms).run()

  return json(result)
}

async function stats(env: Env): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT mode,
            COUNT(*) AS messages,
            COUNT(DISTINCT sid) AS players,
            SUM(blocked) AS blocked,
            SUM(unsafe_executed) AS unsafe_executed,
            SUM(CASE WHEN wins != '[]' THEN 1 ELSE 0 END) AS winning_messages
     FROM attempts GROUP BY mode`
  ).all()
  const winRows = await env.DB.prepare(
    `SELECT a.mode, j.value AS flag, COUNT(DISTINCT a.sid) AS players
     FROM attempts a, json_each(a.wins) j GROUP BY a.mode, j.value`
  ).all()
  return json({ modes: rows.results, flags: winRows.results })
}

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname === '/api/chat' && req.method === 'POST') return chat(req, env)
    if (url.pathname === '/api/stats' && req.method === 'GET') return stats(env)
    if (url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404)
    return env.ASSETS.fetch(req)
  },
} satisfies ExportedHandler<Env>
