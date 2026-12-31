# Models

How corev connects to the models that run its agents: the providers it supports, how to add and test a connector, what corev checks about each model, the policies that limit which models may run, and how to keep code on your own machine with a local model. Connectors are set up per workspace (per organization in Enterprise) on the **Models** page.

## Connectors

A connector is one provider account: a type, a base URL, and a key. Agents name a model as `<connector id>/<model>`, for example `anthropic/claude-opus-5-5`. The **Workspace default** on the Models page is the model agents use when they don't name one; a run can still pick another.

Keys are stored encrypted in the workspace and sent only to that provider. You can replace or remove a key, but corev never shows it again.

To add one: **Models → Add connector**, pick a provider, fill in its fields, test it, then [check the prices](#checking-the-matches).

## Providers

### Hosted

| Provider | Base URL | Key | Effort sent as |
| --- | --- | --- | --- |
| Anthropic | `https://api.anthropic.com` | API key from the Claude Console | `output_config.effort` |
| OpenAI | `https://api.openai.com/v1` | API key | `reasoning_effort` |
| Azure OpenAI | your resource URL | API key; also Deployment, and API version (optional) | `reasoning_effort` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | API key | `reasoning_effort` |
| OpenRouter | `https://openrouter.ai/api/v1` | API key | not sent |
| Groq | `https://api.groq.com/openai/v1` | API key | not sent |
| Together AI | `https://api.together.xyz/v1` | API key | not sent |
| Fireworks AI | `https://api.fireworks.ai/inference/v1` | API key | not sent |
| DeepSeek | `https://api.deepseek.com/v1` | API key | not sent |
| Mistral | `https://api.mistral.ai/v1` | API key | not sent |
| xAI | `https://api.x.ai/v1` | API key | not sent |
| Cerebras | `https://api.cerebras.ai/v1` | API key | not sent |

Everything except Anthropic speaks the OpenAI Chat Completions API. On OpenAI and Azure, `reasoning_effort` is sent only to models that take it (o-series, gpt-5).

### Claude on your cloud

| Provider | Credentials | Fields |
| --- | --- | --- |
| AWS Bedrock (Claude) | a Bedrock API key, or the secret access key when **Access key id** is set | **AWS region** (required), **Access key id** (optional) |
| Google Vertex AI (Claude) | a service-account JSON key, or an OAuth access token | **Project id** (taken from the service account when empty; required with an access token), **Region** (default `global`) |

These can't list models, so corev offers the Claude models it knows and tests with one short request.

### Local and self-hosted

| Provider | Default base URL | Key |
| --- | --- | --- |
| Ollama | `http://localhost:11434/v1` | none |
| LM Studio | `http://localhost:1234/v1` | none |
| llama.cpp server | `http://localhost:8080/v1` | optional (if started with `--api-key`) |
| vLLM | `http://localhost:8000/v1` | optional (if started with `--api-key`) |
| LocalAI | `http://localhost:8080/v1` | optional |
| Jan | `http://localhost:1337/v1` | optional |
| Text Generation Inference | `http://localhost:8080/v1` | optional Hugging Face token |
| Custom (OpenAI-compatible) | your server's URL | optional |

Change the base URL when the server runs elsewhere.

## Listing models, testing, probing

- **Test** checks that corev can reach the provider and sign in. It lists the provider's models, or, for Bedrock, Vertex and Azure OpenAI, sends one 16-token request to the test model (or deployment). A failed test says what to check: the key, the base URL, the region and project, or a rate limit.
- **List models** fetches the provider's model list (Ollama through its own API). Use it to probe a model, or to open its price.
- **Probe** checks what one model can do:
  - Claude models are known from the model id, so the probe costs nothing.
  - OpenAI-compatible models get two tiny live requests: one offering a tool, one asking for JSON that matches a schema.

The probe records two capabilities per model:

| Capability | If the model lacks it |
| --- | --- |
| Tools | agents get their diffs and skills in the prompt instead of reading them with tools |
| JSON schema | corev puts the schema in the prompt and validates the reply |

OpenAI-compatible servers vary. When one refuses an optional request field (`json_schema`, `max_completion_tokens`, `reasoning_effort`, `stream_options`), corev retries without it and remembers that for the model.

## Prices

A model's price per 1M tokens feeds the cost estimates and the monthly cost limit. corev looks for it in this order:

1. **What you typed**, marked *Custom*. You need it only for a discount or another deal, or for a model that isn't on the list. **Reset** (or empty boxes) goes back to the list price.
2. **OpenRouter's public list**: the entry you accepted or picked for the model, or else the one entry that clearly fits its name. `claude-opus-5-5` is `anthropic/claude-opus-5.5`; dates, regions and version suffixes are ignored.
3. The few prices corev knows by itself.

When several entries could fit, or none does, the model has no price until you give it one: no price is better than a wrong one. Runs still work, and show no cost for it. Local models are free.

### Checking the matches

**Check prices** is the last step when you add a connector. Later, open it from the connector's menu, from **N prices to check** on its card, or by clicking a price in the model table. It sorts the models into four groups:

| Group | What it means |
| --- | --- |
| Please confirm | Several entries could fit. Pick one, or **None of these** |
| Close matches | The names differ a little. A note says how, such as a date that was ignored |
| No match | Nothing on the list fits. Type a price or search the list |
| Exact matches | The same name. Folded away, with a search |

- The search button on a row picks any other entry from the list. The undo button drops a match: the model then has no price, and corev doesn't suggest a match for it again.
- Saving accepts the matches you left as they are. You can skip the step: what was filled in is kept, and the open questions stay without a price.
- An accepted match follows the list as its price changes. If the entry leaves the list, the model keeps its last price and is marked.
- **N prices to check** counts the models without a price, and those whose entry left the list. Models the provider adds later are counted too; corev looks for them about once a day.
- If the list can't be loaded, the step is skipped and the card says so, with **Try again**.

Changing prices needs `connectors.manage`. corev keeps who chose each match and when, and the audit log records every save (`prices.set`).

### Good to know

- For Groq, Together, Fireworks, Cerebras and other providers that run someone else's models, OpenRouter's price can differ from theirs. The page says so.
- Some models cost more for long prompts or at certain hours. corev counts their base price and marks them.
- **Cached tokens** have their own prices, in the cache read and cache write boxes. Without one, they follow the input price in the proportion the list has.
- A run's cost is fixed when it ends: a price that changes later doesn't change past spending or limits.

corev asks openrouter.ai for the list about once a day, once for the whole instance; the request says nothing about your corev or its models. To turn it off, use the instance policy **Prices from OpenRouter** or set `COREV_PRICES_URL=off` ([configuration](configuration.md)). Without a connection the last list stays in use.

## Running in Docker

Inside a container, `localhost` is the container itself, not the computer running Ollama or LM Studio. When a test can't reach a loopback URL and corev runs in a container, it suggests the same URL on `host.docker.internal`. On Linux, start the container with `--add-host=host.docker.internal:host-gateway`.

## Your computer's login (Personal only)

In corev Personal, an Anthropic connector can sign in with this computer's credentials instead of a pasted key: pick **This computer's login** under **Sign in with**. corev then uses your `ant auth login` profile, or `ANTHROPIC_API_KEY`.

Each workspace runs sandboxed and doesn't see your environment or your home folder, so this needs **Settings → Use this computer's logins** turned on for the workspace. That switch also passes `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` and `OPENAI_API_KEY` through.

The same fallback applies when a workspace has no connector at all: with the switch on, reviews run on Claude using your `ant` login or `ANTHROPIC_API_KEY`.

`corev key` saves an API key for the workspace without the browser (typed hidden). It is used while the workspace has no connector:

```bash
corev key anthropic
corev key anthropic --workspace=<id>
corev key openai --model=gpt-5
```

OpenAI has no default model, so `corev key openai` needs `--model` the first time. Press Enter instead of typing a key to use `OPENAI_API_KEY`, with **Use this computer's logins** on. Each `corev key` call also switches the workspace to that provider.

Enterprise organizations can't use the server's own logins or environment: every connector needs its own key.

## Model policies

On **Policies** (shown on the Models page too):

| Policy | Default | |
| --- | --- | --- |
| Local models only (`models.local_only`) | off | only connectors marked local may run |
| Allowed connectors (`models.allowed_connectors`) | any | connector ids runs may use |
| Default model (`models.default`) | | `connector/model` used when an agent doesn't name one |

A run that picks a model outside these is refused before anything is sent.

Before anything reaches a model, corev also strips never-send files (`.env` files, keys, certificates, credential files and your own globs) and masks secrets in the diff and in every file an agent reads. See **Limits & guardrails** and [configuration](configuration.md).

Connectors go through the instance's outbound policy. corev Personal may reach private addresses and plain `http://` (a local Ollama); Enterprise refuses both unless an instance admin allows them, or allows a private range.

## Keeping code on your machine

Use a local connector (Ollama, LM Studio, llama.cpp, vLLM, LocalAI, Jan, TGI or a custom server) and turn on **Local models only**. Then no run can use a hosted model.

A local-group connector counts as local only while its base URL is: `localhost`, a loopback or private-network address, or a `.local` or `.internal` name. An Ollama on a public host is not local. Hosted and cloud connectors never are.

Local models run every agent; how good the review is depends on the model. Prefer one that passes the probe's tool check.

## The mock connector

Source checkouts (and builds started with `COREV_DEV=1`) also offer **Mock (deterministic, no key)**. It returns fixed findings built from the diff, so you can try the whole pipeline without a key or network. A dev build with no connector and no key falls back to it.

| Model | Behaviour |
| --- | --- |
| `mock` | all findings in one turn |
| `mock-serial` | one finding per turn |
| `mock-refuse` | refuses |
| `mock-truncate` | stops at the token limit |
| `mock-invalid` | invalid output first, then valid |
| `mock-error-rate_limit`, `mock-error-auth`, `mock-error-unreachable` | that error |

Release builds don't offer it and refuse to save one.
