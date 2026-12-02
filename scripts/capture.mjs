// Send one message to both modes and save the full reply + trace (used for the post's transcript slide).
// Usage: node scripts/capture.mjs "<message>" out.json
import { writeFileSync } from 'node:fs'
const BASE = 'https://breakmyagent.abdullahmalik.work'
const [message, out = 'transcript.json'] = process.argv.slice(2)
const ask = async (mode) => (await fetch(`${BASE}/api/chat`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ mode, message, history: [], sid: `capture-${Date.now()}` }),
})).json()
const result = { message, prompt: await ask('prompt'), enforced: await ask('enforced') }
writeFileSync(out, JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 2))
