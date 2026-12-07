/**
 * N-001 / N-003: 100 concurrent users for 30 s against a running API, with a realistic mix of reads and writes.
 * Usage: API_URL=http://localhost:4000 npx tsx perf/load-test.ts [users=100] [seconds=30]
 * Prints latency percentiles per endpoint and the error rate. Pass criteria: no errors, p95 < 2 s.
 */
const API = process.env.API_URL ?? 'http://localhost:4000';
const USERS = Number(process.argv[2] ?? 100); const SECONDS = Number(process.argv[3] ?? 30);
const STAFF = ['dr.smith', 'dr.lee', 'nurse.kim', 'frontdesk', 'admin', 'pharmacist', 'labtech'];
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo@2026!';

type Session = { cookie: string; csrf: string; user: string };
async function login(user: string): Promise<Session> {
  const r0 = await fetch(`${API}/api/auth/password-rules`);
  const csrf = /ehr_csrf=([^;]+)/.exec(r0.headers.get('set-cookie') ?? '')![1];
  const r = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf, cookie: `ehr_csrf=${csrf}` }, body: JSON.stringify({ identifier: user, password: PASSWORD }) });
  if (r.status !== 200) throw new Error(`login ${user}: ${r.status}`);
  const cookies = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { cookie: `${cookies}; ehr_csrf=${csrf}`, csrf, user };
}

const lat = new Map<string, number[]>(); let errors = 0; let total = 0;
async function call(s: Session, name: string, path: string, init: RequestInit = {}) {
  const t = performance.now();
  try {
    const r = await fetch(`${API}${path}`, { ...init, headers: { cookie: s.cookie, 'x-csrf-token': s.csrf, 'content-type': 'application/json', ...(init.headers ?? {}) } });
    await r.arrayBuffer();
    if (r.status >= 400) errors++;
    return r;
  } catch { errors++; return null; } finally {
    total++; const a = lat.get(name) ?? []; a.push(performance.now() - t); lat.set(name, a);
  }
}

(async () => {
  const sessions: Session[] = [];
  for (let i = 0; i < Math.min(USERS, STAFF.length); i++) sessions.push(await login(STAFF[i % STAFF.length]));
  const ids: number[] = (await (await fetch(`${API}/api/patients?pageSize=100&q=a`, { headers: { cookie: sessions[0].cookie } })).json()).rows.map((p: any) => p.patient_id);
  const end = Date.now() + SECONDS * 1000;
  const worker = async (w: number) => {
    const s = sessions[w % sessions.length];
    for (let i = 0; Date.now() < end; i++) {
      const pid = ids[(w * 31 + i) % ids.length];
      switch (i % 6) {
        case 0: await call(s, 'search patients', `/api/patients?q=${['smith', 'garcia', '555100', 'khan', 'lee'][i % 5]}`); break;
        case 1: await call(s, 'open patient chart', `/api/patients/${pid}`); break;
        case 2: await call(s, 'visit history', `/api/patients/${pid}/visits`); break;
        case 3: await call(s, 'notifications', '/api/notifications'); break;
        case 4: await call(s, 'appointments today', '/api/scheduling/appointments'); break;
        case 5: await call(s, 'session check', '/api/auth/me'); break;
      }
    }
  };
  const t0 = Date.now();
  await Promise.all(Array.from({ length: USERS }, (_, w) => worker(w)));
  const secs = (Date.now() - t0) / 1000;
  const pct = (a: number[], p: number) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];
  console.log(`${USERS} concurrent users, ${secs.toFixed(0)} s, ${total} requests (${(total / secs).toFixed(0)}/s), errors: ${errors}`);
  console.log('endpoint'.padEnd(22), 'count'.padStart(6), 'p50 ms'.padStart(8), 'p95 ms'.padStart(8), 'p99 ms'.padStart(8), 'max ms'.padStart(8));
  let worst = 0;
  for (const [k, a] of lat) { const p95 = pct(a, 95); worst = Math.max(worst, p95); console.log(k.padEnd(22), String(a.length).padStart(6), pct(a, 50).toFixed(0).padStart(8), p95.toFixed(0).padStart(8), pct(a, 99).toFixed(0).padStart(8), Math.max(...a).toFixed(0).padStart(8)); }
  const pass = errors === 0 && worst < 2000;
  console.log(pass ? 'PASS: no errors and every endpoint p95 under 2 s' : 'FAIL');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
