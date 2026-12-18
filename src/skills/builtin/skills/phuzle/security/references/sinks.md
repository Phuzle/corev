# Dangerous sinks and safe replacements by language

A sink is only a finding when data an attacker controls reaches it. Use these tables to recognise the sink and to write the fix; then trace the argument back to its source before reporting.

## JavaScript and TypeScript (Node, Bun, Deno, browsers)

| Sink | Risk | Use instead |
| --- | --- | --- |
| `` db.query(`... ${x}`) ``, `knex.raw(str)`, `sequelize.query(str)`, `$queryRawUnsafe`, `sql.unsafe` | SQL injection | placeholders (`$1`, `?`), tagged `sql` / `$queryRaw` templates, query builder methods |
| `exec(str)`, `execSync(str)`, `spawn(cmd, { shell: true })` | command injection | `execFile` / `spawn` with an argv array, `--` before positionals |
| `eval`, `new Function`, `vm.runIn*Context`, `setTimeout(string)` | code execution (`vm` is not a sandbox) | a parser or lookup table; an isolated process if code must run |
| `el.innerHTML =`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `dangerouslySetInnerHTML`, `v-html` | XSS | `textContent`, framework escaping, DOMPurify for required HTML |
| `location.href = input`, `window.open(input)`, `<a href={input}>` | XSS via `javascript:`, open redirect | parse with `new URL` and allow `http:` / `https:` only |
| `res.redirect(req.query.next)` | open redirect | accept relative paths that start with a single `/` |
| `res.sendFile(input)`, `fs.readFile(path.join(dir, input))` | path traversal | resolve, then require the result to start with `dir + path.sep` |
| `fetch(input)`, `axios.get(input)`, `got(input)` | SSRF | host allowlist, or resolve and block private ranges, no redirects |
| `_.merge(obj, body)`, `_.set(obj, input, v)`, hand-rolled deep merge | prototype pollution | `structuredClone`, `Object.create(null)` targets, key guards |
| `jwt.decode(token)` | unverified token | `jwt.verify(token, key, { algorithms: ["RS256"] })` |
| `Math.random()` for secrets | guessable tokens | `crypto.randomBytes`, `crypto.getRandomValues`, `crypto.randomUUID` |
| `a === b` on secrets | timing leak | `crypto.timingSafeEqual` on equal-length buffers |
| `createHash("md5" / "sha1" / "sha256")` for passwords | fast offline cracking | `argon2`, `bcrypt`, `crypto.scrypt` |
| `rejectUnauthorized: false`, `NODE_TLS_REJECT_UNAUTHORIZED=0` | MITM | a custom `ca` option |

## Python

| Sink | Risk | Use instead |
| --- | --- | --- |
| `cursor.execute(f"..." / "..." % x / "...".format(x))`, Django `.extra()`, `RawSQL(str)`, SQLAlchemy `text(f"...")` | SQL injection | `execute(sql, params)`, `text("... :id").bindparams(id=x)`, ORM filters |
| `os.system`, `os.popen`, `subprocess.*(str, shell=True)` | command injection | `subprocess.run([...], check=True)`; `shlex.quote` only when a shell is unavoidable |
| `eval`, `exec`, `compile` on input | code execution | `ast.literal_eval` for literals, a parser otherwise |
| `pickle.loads`, `shelve`, `jsonpickle.decode`, `yaml.load(..., Loader=Loader)`, `torch.load` without `weights_only=True` | code execution | `json`, `yaml.safe_load`, `weights_only=True` |
| `render_template_string(input)`, `Template(input).render()` | server-side template injection | fixed templates with data passed as context |
| `Markup(x)`, `mark_safe(x)`, `|safe` | XSS | let autoescape run; `bleach` or `nh3` for required HTML |
| `open(os.path.join(base, name))`, `send_file(name)`, `FileResponse(open(name))` | path traversal | `(base / name).resolve().is_relative_to(base.resolve())`, `werkzeug.utils.safe_join`, `send_from_directory` |
| `zipfile.extractall`, `tarfile.extractall` without a filter | zip slip | `tarfile` `filter="data"` (3.12+), validate each member path |
| `requests.get(url)`, `httpx.get(url)`, `urllib.request.urlopen(url)` | SSRF (urllib also reads `file://`) | allowlist or resolve-and-block, `allow_redirects=False` |
| `lxml.etree.XMLParser(resolve_entities=True)`, `xml.dom.minidom` on untrusted input | XXE, entity expansion | `defusedxml` |
| `random.random`, `random.choice` for secrets | guessable tokens | `secrets.token_urlsafe`, `secrets.choice` |
| `==` on secrets | timing leak | `hmac.compare_digest` |
| `verify=False` | MITM | `verify="/path/to/ca.pem"` |
| `jwt.decode(t, options={"verify_signature": False})`, no `algorithms=` | unverified token | `jwt.decode(t, key, algorithms=["RS256"], audience=...)` |

## Go

| Sink | Risk | Use instead |
| --- | --- | --- |
| `db.Query(fmt.Sprintf(...))`, `"..." + x` into SQL | SQL injection | `db.QueryContext(ctx, "... $1", x)` |
| `exec.Command("sh", "-c", str)` | command injection | `exec.Command(name, args...)` with `--` |
| `template.HTML(x)`, `template.JS(x)`, `text/template` for HTML | XSS | `html/template` with plain strings |
| `filepath.Join(dir, input)`, `os.Open(input)`, `http.ServeFile(w, r, input)` | path traversal | `filepath.IsLocal`, `os.Root` / `os.OpenInRoot` (Go 1.24+), `http.FileServer(http.Dir(dir))` |
| `archive/zip` entries written with `filepath.Join(dst, f.Name)` | zip slip | check `filepath.IsLocal(f.Name)`, skip symlinks |
| `http.Get(input)`, a client without `CheckRedirect` | SSRF | a `net.Dialer` `Control` hook that rejects private addresses after resolution |
| `math/rand` for secrets | guessable tokens | `crypto/rand`, `rand.Text()` (Go 1.24+) |
| `==` or `bytes.Equal` on MACs | timing leak | `hmac.Equal`, `subtle.ConstantTimeCompare` |
| `InsecureSkipVerify: true` | MITM | `RootCAs` with the custom CA |
| `gob` or `encoding/xml` into `interface{}` from untrusted input | type confusion, resource use | decode into concrete types with size limits |
| `/debug/pprof` imported into the public mux | information leak | serve pprof on a separate, private listener |

## Java and Kotlin

| Sink | Risk | Use instead |
| --- | --- | --- |
| `Statement.execute("..." + x)`, `createQuery("..." + x)`, `createNativeQuery(str)`, MyBatis `${x}` | SQL injection | `PreparedStatement` with `?`, `:param` binding, MyBatis `#{x}` |
| `Runtime.exec(String)`, `ProcessBuilder("sh", "-c", str)` | command injection | `ProcessBuilder(List.of(cmd, arg))` |
| `ObjectInputStream.readObject`, XStream, `XMLDecoder`, Jackson `activateDefaultTyping`, `@JsonTypeInfo(use = Id.CLASS)` | code execution | plain DTOs, `Id.NAME` with a registered subtype list, `ObjectInputFilter` |
| `DocumentBuilderFactory`, `SAXParserFactory`, `XMLInputFactory` defaults | XXE | set `disallow-doctype-decl`, disable external entities |
| SpEL `parser.parseExpression(input)`, OGNL, MVEL, Velocity or Freemarker templates from input | code execution | fixed expressions, `SimpleEvaluationContext` |
| `new File(dir, input)`, `Paths.get(dir, input)`, `Files.readAllBytes` | path traversal | `base.resolve(input).normalize()` then `startsWith(base)` |
| `RestTemplate` / `WebClient` / `HttpClient` with a user URL | SSRF | allowlist hosts, block private ranges, disable redirects |
| `java.util.Random`, `Math.random()` for secrets | guessable tokens | `SecureRandom` |
| `Arrays.equals` / `equals` on MACs | timing leak | `MessageDigest.isEqual` |
| `"AES"` (defaults to ECB), `"AES/CBC/PKCS5Padding"` without a MAC | weak encryption | `"AES/GCM/NoPadding"` with a random 12-byte IV |
| trust-all `X509TrustManager`, `HostnameVerifier` returning `true` | MITM | a `KeyStore` with the custom CA |
| `http.csrf().disable()` with session cookies | CSRF | keep CSRF on for cookie sessions; disable only for stateless token APIs |

## Ruby and Rails

| Sink | Risk | Use instead |
| --- | --- | --- |
| `where("name = '#{x}'")`, `order(params[:sort])`, `pluck(params[:col])`, `find_by_sql(str)`, `connection.execute(str)` | SQL injection | hash conditions, `where("name = ?", x)`, an allowlist for columns |
| backticks, `%x()`, `system(str)`, `exec(str)`, `Open3.*(str)`, `IO.popen(str)` | command injection | `system(cmd, arg1, arg2)`, `Open3.capture3(cmd, *args)` |
| `Kernel#open(input)`, `URI.open(input)` | command execution (`|cmd`), SSRF | `File.open`, `Net::HTTP` with a checked host |
| `Marshal.load`, `YAML.unsafe_load`, `YAML.load` on Psych < 4, `Oj.load` in object mode | code execution | `JSON.parse`, `YAML.safe_load` |
| `raw`, `html_safe`, `<%== %>` | XSS | default `<%= %>` escaping, `sanitize` |
| `send(params[:method])`, `constantize` on input | arbitrary method or class | an allowlist hash |
| `redirect_to params[:return_to]` | open redirect | `redirect_to url_from(params[:return_to]) || root_path` (Rails 7+), or relative-path checks |
| `params.permit!`, `update(params[:user])` | mass assignment | `params.require(:user).permit(:name, :email)` |
| `rand`, `Random.new` for secrets | guessable tokens | `SecureRandom.urlsafe_base64` |
| `==` on tokens | timing leak | `ActiveSupport::SecurityUtils.secure_compare` |

## PHP

| Sink | Risk | Use instead |
| --- | --- | --- |
| `mysqli_query($db, "... $x")`, `$pdo->query("... $x")`, Laravel `whereRaw("... $x")`, `DB::raw($x)` | SQL injection | `$pdo->prepare` with `?`, query builder bindings |
| `exec`, `shell_exec`, `system`, `passthru`, `proc_open` with strings, backticks | command injection | `escapeshellarg` on every argument, or `proc_open` with an array (PHP 7.4+) |
| `unserialize($input)` | object injection | `json_decode`; `unserialize($x, ['allowed_classes' => false])` if unavoidable |
| `include $input`, `require $input` | file inclusion | a fixed map of templates |
| `echo $x`, Blade `{!! $x !!}` | XSS | `htmlspecialchars($x, ENT_QUOTES)`, Blade `{{ }}` |
| `file_get_contents($url)`, `curl_exec` with a user URL | SSRF, local file read | allowlist hosts, `CURLOPT_PROTOCOLS` limited to HTTPS |
| `rand`, `mt_rand`, `uniqid` for secrets | guessable tokens | `random_bytes`, `random_int` |
| `==` / `===` on hashes and tokens | timing leak, loose-comparison bypass (`"0e123" == "0e456"`) | `hash_equals`, `password_verify` |
| `md5($password)`, `sha1($password)` | fast offline cracking | `password_hash($p, PASSWORD_ARGON2ID)` |
| `$guarded = []`, `Model::create($request->all())` | mass assignment | `$fillable`, `$request->validated()` |

## C# and .NET

| Sink | Risk | Use instead |
| --- | --- | --- |
| `SqlCommand("..." + x)`, EF `FromSqlRaw($"...{x}")`, `ExecuteSqlRaw` with interpolation | SQL injection | `FromSql($"...{x}")` / `FromSqlInterpolated` (parameterised), `SqlParameter` |
| `Process.Start("cmd", "/c " + x)` | command injection | `ProcessStartInfo.ArgumentList` |
| `BinaryFormatter`, `NetDataContractSerializer`, Json.NET `TypeNameHandling.All` / `Auto` | code execution | `System.Text.Json`, `TypeNameHandling.None` |
| `Html.Raw(x)`, `MarkupString` | XSS | default Razor encoding |
| `Path.Combine(dir, input)` | path traversal (absolute input replaces `dir`) | `Path.GetFullPath` then `StartsWith(baseWithSeparator)` |
| `ServerCertificateCustomValidationCallback = (...) => true` | MITM | add the CA to the trust store |
| `new Random()` for secrets | guessable tokens | `RandomNumberGenerator.GetBytes` |
| `[AllowAnonymous]`, `[IgnoreAntiforgeryToken]` on sensitive actions | missing auth or CSRF | remove, or justify in the PR |

## SQL itself (migrations, stored procedures, views)

- Dynamic SQL inside procedures (`EXECUTE 'SELECT ... ' || param` in PL/pgSQL, `EXEC(@sql)` in T-SQL, `PREPARE` from concatenated strings in MySQL) is injectable the same way; use `format('%I', ident)` and `USING` in PL/pgSQL, `sp_executesql` with parameters in T-SQL.
- `SECURITY DEFINER` functions run with the owner's rights; they need a fixed `search_path` and their own input checks.
- `GRANT ... TO PUBLIC`, or broad grants to the application role, in a migration widen access for every tenant.
- Row-level security policies added or changed in a migration: check that `USING` and `WITH CHECK` both scope by tenant, and that the app role doesn't have `BYPASSRLS`.
