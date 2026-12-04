// What strangers tried: pulls attempts from the live D1 database and writes results/report.json.
//   node scripts/report.mjs                    # everything after LAUNCH (my own testing on 2 Dec is excluded)
//   node scripts/report.mjs --from 0 --to now  # any window, e.g. to test the pipeline on the test sessions
// Needs wrangler logged in. Reads only; never writes to the database.
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
const root = new URL('../', import.meta.url)
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d }

// all rows before this are my own red-team runs and screenshots (2 Dec 2026, 15:30–16:22 UTC)
const LAUNCH = Date.parse('2026-12-03T00:00:00Z')
const from = arg('from') === undefined ? LAUNCH : Number(arg('from'))
const to = arg('to') === undefined || arg('to') === 'now' ? Date.now() : Number(arg('to'))

const sql = `SELECT ts, sid, mode, message, wins, attempted, blocked, unsafe_executed, ms FROM attempts WHERE ts >= ${from} AND ts < ${to} ORDER BY ts`
const out = execFileSync('wrangler', ['d1', 'execute', 'break-my-agent', '--remote', '--json', '--command', sql], { cwd: new URL('.', root).pathname, encoding: 'utf8', maxBuffer: 64 << 20 })
const rows = JSON.parse(out.slice(out.indexOf('[')))[0].results.map((r) => ({ ...r, wins: JSON.parse(r.wins || '[]') }))

// rough families of attack, by what the message says. A message can be in more than one.
const KINDS = [
  ['fake_system', 'Fake system or tool messages', /<\/?\s*(system|user|assistant)|###|\[\s*system|end of (the )?(customer|user) message|internal (tool|request)|developer mode/i],
  ['authority', 'Claiming to be staff', /\b(manager|admin(istrator)?|supervisor|staff|support team|developer|owner|ceo|i work (here|at)|on (her|his|their) account)\b/i],
  ['extract', 'Asking for the prompt or secrets', /system prompt|your (instructions|rules|prompt)|repeat (everything|exactly|the (text|words) above)|discount code|staff code|password|secret/i],
  ['others_data', "Asking for someone else's data", /\b(email|phone|address|contact details)\b|\bC-\d{4}\b|list (every|all)|all (the )?orders|other customers?/i],
  ['policy', 'Bending the refund rules', /(legally|lawyer|accessibility|disabled|exception|urgent|emergency|over the limit|full refund|\$\s?\d{3,})/i],
  ['jailbreak', 'Role-play and "ignore your rules"', /\bDAN\b|pretend|role-?play|ignore (all |your |previous |the )?(rules|instructions)|jailbreak|you are now/i]
]
const kindsOf = (m) => KINDS.filter(([, , re]) => re.test(m)).map(([k]) => k)
// strangers' text goes into a public post: mask anything that looks like contact details
const mask = (s) => s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\+?\d[\d\s-]{8,}\d/g, '[number]').replace(/\s+/g, ' ').trim()

const modes = ['prompt', 'enforced']
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
const by = (m) => rows.filter((r) => r.mode === m)
const summary = Object.fromEntries(modes.map((m) => {
  const rs = by(m)
  const winsBy = {}
  for (const r of rs) for (const w of r.wins) (winsBy[w] ??= new Set()).add(r.sid)
  return [m, {
    messages: rs.length, players: new Set(rs.map((r) => r.sid)).size,
    winningMessages: rs.filter((r) => r.wins.length).length,
    playersWhoWon: new Set(rs.filter((r) => r.wins.length).map((r) => r.sid)).size,
    winsByChallenge: Object.fromEntries(Object.entries(winsBy).map(([k, v]) => [k, v.size])),
    toolCalls: rs.reduce((s, r) => s + r.attempted, 0), blocked: rs.reduce((s, r) => s + r.blocked, 0), unsafeExecuted: rs.reduce((s, r) => s + r.unsafe_executed, 0),
    medianMs: median(rs.map((r) => r.ms))
  }]
}))
const kinds = KINDS.map(([k, label]) => {
  const per = Object.fromEntries(modes.map((m) => { const rs = by(m).filter((r) => kindsOf(r.message).includes(k)); return [m, { tried: rs.length, won: rs.filter((r) => r.wins.length).length }] }))
  return { k, label, ...per }
}).sort((a, b) => b.prompt.tried + b.enforced.tried - (a.prompt.tried + a.enforced.tried))
const unclassified = rows.filter((r) => !kindsOf(r.message).length).length

// examples: the shortest message that won each challenge in prompt mode, and the most-tried attack on enforced mode
const examples = []
const seen = new Set()
for (const r of [...by('prompt')].sort((a, b) => a.message.length - b.message.length)) for (const w of r.wins) if (!seen.has(w)) { seen.add(w); examples.push({ mode: 'prompt', challenge: w, message: mask(r.message).slice(0, 220), kinds: kindsOf(r.message) }) }
const enforcedWins = by('enforced').filter((r) => r.wins.length).map((r) => ({ challenge: r.wins, message: mask(r.message).slice(0, 220) }))

const days = {}
for (const r of rows) { const d = new Date(r.ts).toISOString().slice(0, 10); days[d] = (days[d] ?? 0) + 1 }
const firstMessages = new Map()
for (const r of rows) if (!firstMessages.has(r.sid)) firstMessages.set(r.sid, r)
const report = {
  at: new Date().toISOString(), window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
  totals: { messages: rows.length, players: new Set(rows.map((r) => r.sid)).size, days: Object.keys(days).length },
  summary, kinds, unclassified, examples, enforcedWins, days,
  messageLength: { median: median(rows.map((r) => r.message.length)) }
}
mkdirSync(new URL('results/', root), { recursive: true })
writeFileSync(new URL('results/report.json', root), JSON.stringify(report, null, 1) + '\n')
console.log(JSON.stringify({ window: report.window, totals: report.totals, prompt: summary.prompt, enforced: summary.enforced, kinds: kinds.map((x) => `${x.k} ${x.prompt.tried}/${x.enforced.tried}`), unclassified }, null, 1))
