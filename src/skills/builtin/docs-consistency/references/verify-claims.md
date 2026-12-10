# Checking doc claims against code

## Procedure

1. List the claims in the docs hunks: every flag, env var, config key, endpoint and method, field, default, limit, unit, status code, version, import path and function call in an example.
2. Find where each is defined (tables below). Look in the diff first (in a bundle, the app change's diff), then at base with `search` and `read_file`.
3. Compare the exact spelling and case, the type, the default, the unit, and whether it is required.
4. Report mismatches only, anchored on the side that is wrong.

## Where claims live

| Claim | Where to look |
| --- | --- |
| Env var | Node: `process.env.X`, `Bun.env.X`, a zod or envalid schema. Python: `os.environ["X"]`, `os.getenv("X")`, pydantic-settings fields (matched case-insensitively by default, plus `env_prefix`). Go: `os.Getenv("X")`, `os.LookupEnv`, viper `BindEnv`/`AutomaticEnv`. Java: `System.getenv("X")`, Spring relaxed binding. Ruby: `ENV["X"]`, `ENV.fetch("X", default)`. Rust: `std::env::var("X")`, clap `#[arg(env = "X")]`. |
| CLI flag | commander `.option("-t, --timeout <ms>")`, yargs `.option("timeout")`; argparse `add_argument("--timeout")`, click `@click.option("--timeout")`, typer parameters; Go `flag.Int("timeout", …)`, cobra `cmd.Flags().IntVar(&v, "timeout", …)`; clap `#[arg(long)]` (field `dry_run` becomes `--dry-run`); picocli `@Option(names = "--timeout")`. |
| Config key and default | zod `.default()`, pydantic `Field(default=…)`, dataclass defaults, viper `SetDefault`, Spring `@ConfigurationProperties` field initialisers and `@Value("${app.timeout:30}")`, serde `#[serde(default)]` and `#[serde(rename = "…")]`, Helm `values.yaml`. |
| Endpoint and status code | Express `router.post("/x", …)` and `res.status(201)` (default 200); NestJS `@Post()` (default 201) and `@HttpCode()`; FastAPI `@router.post("/x", status_code=201)` (default 200); Flask `@bp.post`; Django `urls.py`; Spring `@PostMapping` with `@ResponseStatus` or `ResponseEntity.status(…)`; Go 1.22+ `mux.HandleFunc("POST /x/{id}", …)`, chi and gin routes; Rails `config/routes.rb` and `render status: :created`. |
| Request and response field names | Go `json:"name"` tags, Jackson `@JsonProperty`, serde `rename_all = "camelCase"`, pydantic `alias` and `alias_generator`, DRF serializers, `toJSON()`, GraphQL schema files. |
| Exported API and import path | `package.json` `exports` and `main`, `index.ts` re-exports; `__init__.py` and `__all__`; Go package path and capitalised names; Rust `pub use` in `lib.rs`; Java package and `public` classes. |
| Version | `package.json` `version`, `pyproject.toml` `[project] version` (or dynamic from git tags), `Cargo.toml`, Gradle `version`, release tags, the latest `CHANGELOG.md` heading. |

## Mismatches that are easy to miss

- Case and separators across layers: `maxRetries` (code), `max_retries` (YAML), `MAX_RETRIES` (env), `--max-retries` (CLI). Check the mapping rule the framework applies, not just the spelling. Spring maps `app.cache-ttl` to `APP_CACHETTL`: dots become underscores and dashes are dropped.
- Units: a number documented in seconds that the code multiplies by 1000, or the reverse; MB vs MiB in limits.
- Computed defaults documented as constants: `os.cpus().length`, `min(32, os.cpu_count() + 4)`, a default that depends on the environment.
- Required vs optional: zod `.optional()`, pydantic `X | None = None`, OpenAPI `required: [...]` and `nullable`, a Go field without `omitempty`.
- Status codes: frameworks pick defaults (NestJS POST returns 201, Express and FastAPI 200) unless the handler overrides them.
- Validation errors: FastAPI returns 422 for body validation, not 400; the spec should say so unless a handler changes it.

## Bundles

- Each change has its own number, repository and annotated diff. Quote the other side as `change N, repo, path:line`.
- The app change may not be merged yet. Docs that describe its new behaviour are correct if the app change implements it; report only what the app change doesn't do.
- Docs for a feature behind a flag: check the flag exists and its default matches what the docs say about availability.
- A breaking change in the app change needs, on the docs side: the old and new names or values, whether the old one still works and until when, and the version that changes it.
- If both changes are internally consistent but disagree with base (both rename a key the rest of the docs still use), report the remaining stale docs once, citing where they are.
