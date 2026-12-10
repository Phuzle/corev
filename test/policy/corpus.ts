// Fake secrets for the redaction tests. Every token is built at runtime from
// pieces and a seeded generator, so no token-shaped string is ever in the repo
// (GitHub push protection would block it) and every run sees the same values.

export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const DIGITS = "0123456789";
export const ALNUM = UPPER + LOWER + DIGITS;
const B64 = ALNUM + "+/";
const B64URL = ALNUM + "-_";
const HEX = "0123456789abcdef";

export function generator(seed: number) {
  const rnd = seeded(seed);
  const pick = (chars: string, n: number) => Array.from({ length: n }, () => chars[Math.floor(rnd() * chars.length)]).join("");
  // Ends in a digit: some rules (and real tokens) always have one.
  const alnum = (n: number) => pick(ALNUM, n - 1) + pick(DIGITS, 1);
  const b64url = (s: string) => Buffer.from(s).toString("base64url");
  return {
    pick,
    alnum,
    upperNum: (n: number) => pick(UPPER + DIGITS, n),
    hex: (n: number) => pick(HEX, n),
    b64: (n: number) => pick(B64, n),
    b64url: (n: number) => pick(B64URL, n),
    uuid: () => `${pick(HEX, 8)}-${pick(HEX, 4)}-4${pick(HEX, 3)}-a${pick(HEX, 3)}-${pick(HEX, 12)}`,
    jwt: () => [b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })), b64url(JSON.stringify({ sub: pick(DIGITS, 10), iat: 1700000000 })), pick(B64URL, 43)].join("."),
    pemBody: (lines: number) => Array.from({ length: lines }, (_, i) => (i === lines - 1 ? pick(B64, 24) + "==" : pick(B64, 64))),
  };
}

export const BEGIN_RSA = "-----BEGIN " + "RSA PRIVATE" + " KEY-----";
export const END_RSA = "-----END " + "RSA PRIVATE" + " KEY-----";
export const BEGIN_PKCS8 = "-----BEGIN " + "PRIVATE" + " KEY-----";
export const END_PKCS8 = "-----END " + "PRIVATE" + " KEY-----";

export interface Positive {
  name: string;
  kind: string;
  /** The text to redact; it contains `secret`. */
  text: string;
  secret: string;
  /** For config-only rules. */
  path?: string;
}

/** One case per rule, each with its own fake value. */
export function positives(seed = 0xc0ffee): Positive[] {
  const g = generator(seed);
  const cases: Positive[] = [];
  const add = (name: string, kind: string, secret: string, text: (s: string) => string, path?: string) => cases.push({ name, kind, secret, text: text(secret), path });

  add("AWS access key id", "aws-access-key", "AK" + "IA" + g.upperNum(16), (s) => `aws_access_key_id = ${s}`);
  add("AWS temporary key id", "aws-access-key", "AS" + "IA" + g.upperNum(16), (s) => `"AccessKeyId": "${s}",`);
  add("AWS secret key", "aws-secret-key", g.pick(ALNUM + "/+", 39) + "7", (s) => `aws_secret_access_key = ${s}`);
  add("GitHub classic PAT", "github-token", "gh" + "p_" + g.alnum(36), (s) => `const token = "${s}";`);
  add("GitHub OAuth token", "github-token", "gh" + "o_" + g.alnum(36), (s) => `oauth: ${s}`);
  add("GitHub app token", "github-token", "gh" + "s_" + g.alnum(36), (s) => `git clone https://x-access-token:${s}@github.com/acme/app.git`);
  add("GitHub fine-grained PAT", "github-token", "github" + "_pat_" + g.alnum(22) + "_" + g.alnum(59), (s) => `GH_TOKEN=${s}`);
  add("GitLab PAT", "gitlab-token", "gl" + "pat-" + g.alnum(20), (s) => `export GITLAB_TOKEN=${s}`);
  add("GitLab deploy token", "gitlab-token", "gl" + "dt-" + g.alnum(20), (s) => `  deploy_token: "${s}"`);
  add("Slack bot token", "slack-token", "xo" + "xb-" + g.pick(DIGITS, 12) + "-" + g.pick(DIGITS, 13) + "-" + g.alnum(24), (s) => `SLACK_BOT_TOKEN=${s}`);
  add("Slack user token", "slack-token", "xo" + "xp-" + g.pick(DIGITS, 12) + "-" + g.pick(DIGITS, 12) + "-" + g.alnum(32), (s) => `client = WebClient("${s}")`);
  add("Slack webhook", "slack-webhook", "T" + g.upperNum(10) + "/B" + g.upperNum(10) + "/" + g.alnum(24), (s) => `notify: https://hooks.` + `slack.com/services/${s}`);
  add("Stripe live secret key", "stripe-key", "sk" + "_live_" + g.alnum(24), (s) => `Stripe.api_key = "${s}"`);
  add("Stripe restricted key", "stripe-key", "rk" + "_live_" + g.alnum(24), (s) => `stripe(${JSON.stringify(s)})`);
  add("Anthropic key", "anthropic-key", "sk-" + "ant-api03-" + g.b64url(93) + "AA", (s) => `ANTHROPIC_API_KEY=${s}`);
  add("OpenAI project key", "openai-key", "sk-" + "proj-" + g.b64url(60), (s) => `client = OpenAI(api_key="${s}")`);
  add("OpenAI legacy key", "openai-key", "sk-" + g.alnum(20) + "T3Blbk" + "FJ" + g.alnum(20), (s) => `openai.api_key = '${s}'`);
  add("OpenRouter key", "openrouter-key", "sk-" + "or-v1-" + g.hex(64), (s) => `OPENROUTER_API_KEY=${s}`);
  add("Groq key", "groq-key", "gs" + "k_" + g.alnum(52), (s) => `groq = Groq(api_key="${s}")`);
  add("xAI key", "xai-key", "xa" + "i-" + g.alnum(80), (s) => `XAI_API_KEY=${s}`);
  add("Hugging Face token", "huggingface-token", "h" + "f_" + g.alnum(34), (s) => `login(token="${s}")`);
  add("Google API key", "google-api-key", "AI" + "za" + g.b64url(34) + "9", (s) => `const maps = loadMaps("${s}");`);
  add("Google OAuth client secret", "google-oauth", "GOC" + "SPX-" + g.b64url(27) + "1", (s) => `"client_info": "${s}"`);
  add("Azure storage key", "azure-key", g.b64(86) + "==", (s) => `"Storage": "DefaultEndpointsProtocol=https;AccountName=acme;AccountKey=${s};EndpointSuffix=core.windows.net"`);
  add("Azure Service Bus key", "azure-key", g.b64(43) + "=", (s) => `Endpoint=sb://acme.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=${s}`);
  add("Azure SAS signature", "azure-key", g.b64(40) + "%3D", (s) => `fetch("https://acme.blob.core.windows.net/c/x.bin?sv=2022-11-02&sr=b&sp=r&sig=${s}")`);
  add("npm token", "npm-token", "np" + "m_" + g.alnum(36), (s) => `//registry.npmjs.org/:_authToken=${s}`);
  add("npm _auth", "npm-token", g.b64(40) + "=", (s) => `//npm.acme.dev/:_auth=${s}`);
  add("PyPI token", "pypi-token", "pyp" + "i-AgEIcHlwaS5vcmc" + g.b64url(70), (s) => `password = ${s}`, ".pypirc");
  add("PEM on one line (JSON)", "private-key", "\\n" + g.b64(64) + "\\n" + g.b64(64) + "\\n", (s) => `  "private_key": "${BEGIN_PKCS8}${s}${END_PKCS8}\\n",`);
  add("JWT", "jwt", g.jwt(), (s) => `Authorization: Bearer ${s}`);
  add("Bearer token", "bearer-token", g.alnum(40), (s) => `curl -H "Authorization: Bearer ${s}" https://api.acme.dev`);
  add("Basic auth header", "bearer-token", Buffer.from("svc:" + g.alnum(16)).toString("base64"), (s) => `headers["Authorization"] = "Basic ${s}"`);
  add("Postgres URL", "url-credential", g.alnum(16), (s) => `DATABASE_URL=postgres://app:${s}@db.internal:5432/app`);
  add("Redis URL, no user", "url-credential", g.alnum(20), (s) => `redis = Redis.from_url("redis://:${s}@cache:6379/0")`);
  add("Token as URL user", "url-credential", g.alnum(32), (s) => `git remote add origin https://${s}@git.acme.dev/acme/app.git`);
  add("SQL Server connection string", "password", g.alnum(14) + "!", (s) => `"Db": "Server=tcp:db.acme.net,1433;Initial Catalog=app;User ID=app;Password=${s};"`);
  add(".env secret", "secret", g.alnum(48), (s) => `SESSION_SECRET=${s}`, ".env.example");
  add("YAML password", "secret", g.alnum(12), (s) => `  password: ${s}`, "deploy/values.yaml");
  add("YAML list item", "secret", g.alnum(24), (s) => `  - api_key: ${s}`, "config/clients.yml");
  add("INI password with spaces", "secret", g.alnum(10), (s) => `db_password = ${s}`, "app.ini");
  add("JSON client secret", "secret", g.alnum(32), (s) => `  "client_secret": "${s}",`);
  add("TS camelCase", "secret", g.alnum(28), (s) => `  private readonly apiKey = '${s}';`);
  add("Python constant", "secret", g.alnum(10), (s) => `DB_PASSWORD = "${s}"`);
  add("Go struct field", "secret", g.alnum(24), (s) => `	Token: "${s}",`);
  add("PHP array", "secret", g.alnum(24), (s) => `    'secret' => '${s}',`);
  add("CLI flag", "secret", g.alnum(12), (s) => `mysql --password="${s}" app`);
  add("Rails secret_key_base", "secret", g.hex(64), (s) => `SECRET_KEY_BASE=${s}`);
  add("Dockerfile ENV", "secret", g.alnum(30), (s) => `ENV API_TOKEN=${s}`, "Dockerfile");
  return cases;
}

/** Lines that look a little like secrets but aren't, and must come back unchanged. */
export function negatives(seed = 0xbeef): { name: string; text: string; path?: string }[] {
  const g = generator(seed);
  const sha = g.hex(40);
  return [
    { name: "git SHA", text: `commit ${sha}\nSubproject commit ${g.hex(40)}\nsha: ${g.hex(40)}\n"sha256": "${g.hex(64)}"` },
    { name: "npm lockfile integrity", text: `      "integrity": "sha512-${g.b64(86)}==",` },
    { name: "yarn lockfile integrity", text: `  integrity sha1-${g.b64(27)}=` },
    { name: "UUIDs", text: `id: ${g.uuid()}\n"request_id": "${g.uuid()}"\nuuid = "${g.uuid()}"` },
    {
      name: "base64 image",
      // A token prefix by chance inside the image data must not count.
      text: `<img src="data:image/png;base64,${g.b64(300)}/AI${"za"}${g.pick(ALNUM, 35)}+${g.b64(300)}==" alt="logo">`,
    },
    { name: "xxx placeholder", text: `GITHUB_TOKEN=${"gh" + "p_" + "x".repeat(36)}` },
    { name: "angle-bracket placeholder", text: `api_key: <token>\n"Authorization": "Bearer <your-token>"` },
    { name: "changeme", text: `password: changeme\nDB_PASSWORD=change_me` },
    { name: "AWS docs example key", text: `aws_access_key_id = ${"AK" + "IA" + "IOSFODNN7" + "EXAMPLE"}` },
    { name: "your_ placeholder", text: `SECRET_KEY=your_secret_key_here` },
    { name: "starred placeholder", text: `token: "********"` },
    { name: "env references", text: `token: "\${GITHUB_TOKEN}"\npassword: \${{ secrets.DB_PASSWORD }}\napi_key = os.environ["API_KEY"]\nconst token = process.env.GITHUB_TOKEN;\nPASSWORD=$DB_PASSWORD` },
    { name: "template references", text: `password: "{{ vault_db_password }}"\nsecret: !Ref DbSecret\nkey: "{{ .Values.apiKey }}"` },
    { name: "code identifiers", text: `max_tokens: 4096\ntoken_type: "Bearer"\nsort_key: "created_at"\nprimary_key: id\npassword_min_length: 12\nconst KEY = "Enter";` },
    { name: "settings references", text: `api_key = settings.API_KEY\ntoken: GITHUB_TOKEN` },
    { name: "k8s key fields", text: `- key: app.kubernetes.io/name\n  operator: In\nsecretKeyRef:\n  name: db-secret\n  key: password\nkey: Content-Type` },
    { name: "form fields", text: `<input type="password" name="password" placeholder="Your password">\nlabel: "Password"` },
    { name: "words as values", text: `token: test-token\nsecret: my-app-secret\napi_key: not-set` },
    { name: "templated bearer", text: "fetch(url, { headers: { Authorization: `Bearer ${token}` } })" },
    { name: "placeholder URL credentials", text: `postgres://user:password@localhost/db\npostgres://\${DB_USER}:\${DB_PASS}@db/app` },
    { name: "booleans and paths", text: `secret: true\nSSL_KEY=/etc/ssl/private/server.key\ntoken_file: ./token.txt` },
    { name: "PEM marker in code", text: `if (pem.startsWith("${BEGIN_RSA}")) {\n  return parse(pem);\n}` },
    { name: "unquoted assignment in code", text: `password = form.password_field\napiKey: config.apiKey,`, path: "src/app.ts" },
    // Found by running the redactor over corev's own source.
    { name: "names inside UI strings", text: `if (!unlock(await ask("corev passphrase: "))) die("wrong passphrase");\n{has ? "Change passphrase" : "Set passphrase"}`, path: "src/main.ts" },
    { name: "dotted identifiers", text: `{ key: "guardrails.forbidden_suggestions", label: "Forbidden" }` },
    { name: "npm config in a docs table", text: "| npm | `.npmrc` `registry=`, `//host/:_authToken=` |", path: "docs/ecosystems.md" },
  ];
}
