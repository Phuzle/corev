// Official marks of third-party products (model providers, git hosts, chat
// apps, languages…). Simple Icons (CC0) first, imported one by one so unused
// marks are tree-shaken; official press-kit SVGs from src/assets/brands for the
// rest. Never draw or approximate a brand: unknown products get a lucide icon.
// Rules: .claude/skills/icons/SKILL.md.
import { cn } from "cn";
import { Bot, Building2, Cloud, Code, KeyRound, type LucideIcon, Mail, MessageSquare, Server, Workflow } from "lucide-react";
import type { CSSProperties } from "react";
import type { SimpleIcon } from "simple-icons";
import {
  siAnsible,
  siAnthropic,
  siApple,
  siAsana,
  siAuth0,
  siAuthentik,
  siBiome,
  siBitbucket,
  siBrevo,
  siBuildkite,
  siBun,
  siC,
  siCircleci,
  siClaude,
  siCline,
  siCloudflare,
  siCodeberg,
  siConfluence,
  siCplusplus,
  siCss,
  siCursor,
  siDart,
  siDatadog,
  siDeepseek,
  siDeno,
  siDiscord,
  siDjango,
  siDocker,
  siDotnet,
  siElixir,
  siForgejo,
  siGit,
  siGitea,
  siGithub,
  siGithubactions,
  siGithubcopilot,
  siGitlab,
  siGmail,
  siGnubash,
  siGo,
  siGoogle,
  siGooglechat,
  siGooglecloud,
  siGooglegemini,
  siGrafana,
  siGraphql,
  siHelm,
  siHomebrew,
  siHono,
  siHuggingface,
  siJavascript,
  siJenkins,
  siJetbrains,
  siJira,
  siJson,
  siKeycloak,
  siKotlin,
  siKubernetes,
  siLinear,
  siLinux,
  siLmstudio,
  siLua,
  siMailgun,
  siMarkdown,
  siMatrix,
  siMattermost,
  siMeta,
  siMistralai,
  siModelcontextprotocol,
  siMongodb,
  siMysql,
  siNeon,
  siNeovim,
  siNextdotjs,
  siNodedotjs,
  siNotion,
  siNpm,
  siNvidia,
  siOkta,
  siOllama,
  siOpenid,
  siOpenjdk,
  siOpenrouter,
  siOpsgenie,
  siPagerduty,
  siPerplexity,
  siPhp,
  siPostgresql,
  siPrisma,
  siPrometheus,
  siPython,
  siRadixui,
  siReact,
  siReactquery,
  siRedis,
  siRenovate,
  siReplicate,
  siResend,
  siRocketdotchat,
  siRuby,
  siRubyonrails,
  siRust,
  siScala,
  siSentry,
  siShortcut,
  siSourcehut,
  siSparkpost,
  siSpring,
  siSqlite,
  siStorybook,
  siStripe,
  siSupabase,
  siSvelte,
  siSwift,
  siTailscale,
  siTailwindcss,
  siTelegram,
  siTerraform,
  siTestinglibrary,
  siTrello,
  siTurborepo,
  siTypescript,
  siVercel,
  siVite,
  siVitest,
  siVuedotjs,
  siWebauthn,
  siWindsurf,
  siX,
  siXstate,
  siYaml,
  siZig,
  siZod,
  siZulip,
} from "simple-icons";
import { type BrandKind, type OfficialBrandId, officialBrands } from "@/assets/brands";

const simple = {
  ansible: siAnsible,
  anthropic: siAnthropic,
  apple: siApple,
  asana: siAsana,
  auth0: siAuth0,
  authentik: siAuthentik,
  biome: siBiome,
  bitbucket: siBitbucket,
  brevo: siBrevo,
  buildkite: siBuildkite,
  bun: siBun,
  c: siC,
  circleci: siCircleci,
  claude: siClaude,
  cline: siCline,
  cloudflare: siCloudflare,
  codeberg: siCodeberg,
  confluence: siConfluence,
  cplusplus: siCplusplus,
  css: siCss,
  cursor: siCursor,
  dart: siDart,
  datadog: siDatadog,
  deepseek: siDeepseek,
  deno: siDeno,
  discord: siDiscord,
  django: siDjango,
  docker: siDocker,
  dotnet: siDotnet,
  elixir: siElixir,
  forgejo: siForgejo,
  git: siGit,
  gitea: siGitea,
  github: siGithub,
  githubactions: siGithubactions,
  githubcopilot: siGithubcopilot,
  gitlab: siGitlab,
  gmail: siGmail,
  gnubash: siGnubash,
  go: siGo,
  google: siGoogle,
  googlechat: siGooglechat,
  googlecloud: siGooglecloud,
  googlegemini: siGooglegemini,
  grafana: siGrafana,
  graphql: siGraphql,
  helm: siHelm,
  homebrew: siHomebrew,
  hono: siHono,
  huggingface: siHuggingface,
  java: siOpenjdk,
  javascript: siJavascript,
  jenkins: siJenkins,
  jetbrains: siJetbrains,
  jira: siJira,
  json: siJson,
  keycloak: siKeycloak,
  kotlin: siKotlin,
  kubernetes: siKubernetes,
  linear: siLinear,
  linux: siLinux,
  lmstudio: siLmstudio,
  lua: siLua,
  mailgun: siMailgun,
  markdown: siMarkdown,
  matrix: siMatrix,
  mattermost: siMattermost,
  mcp: siModelcontextprotocol,
  meta: siMeta,
  mistralai: siMistralai,
  mongodb: siMongodb,
  mysql: siMysql,
  neon: siNeon,
  neovim: siNeovim,
  nextdotjs: siNextdotjs,
  nodedotjs: siNodedotjs,
  notion: siNotion,
  npm: siNpm,
  nvidia: siNvidia,
  okta: siOkta,
  ollama: siOllama,
  openid: siOpenid,
  openrouter: siOpenrouter,
  opsgenie: siOpsgenie,
  pagerduty: siPagerduty,
  perplexity: siPerplexity,
  php: siPhp,
  postgresql: siPostgresql,
  prisma: siPrisma,
  prometheus: siPrometheus,
  python: siPython,
  radixui: siRadixui,
  rails: siRubyonrails,
  react: siReact,
  reactquery: siReactquery,
  redis: siRedis,
  renovate: siRenovate,
  replicate: siReplicate,
  resend: siResend,
  rocketchat: siRocketdotchat,
  ruby: siRuby,
  rust: siRust,
  scala: siScala,
  sentry: siSentry,
  shortcut: siShortcut,
  sourcehut: siSourcehut,
  sparkpost: siSparkpost,
  spring: siSpring,
  sqlite: siSqlite,
  storybook: siStorybook,
  stripe: siStripe,
  supabase: siSupabase,
  svelte: siSvelte,
  swift: siSwift,
  tailscale: siTailscale,
  tailwindcss: siTailwindcss,
  telegram: siTelegram,
  terraform: siTerraform,
  testinglibrary: siTestinglibrary,
  trello: siTrello,
  turborepo: siTurborepo,
  typescript: siTypescript,
  vercel: siVercel,
  vite: siVite,
  vitest: siVitest,
  vue: siVuedotjs,
  webauthn: siWebauthn,
  windsurf: siWindsurf,
  x: siX,
  xstate: siXstate,
  yaml: siYaml,
  zig: siZig,
  zod: siZod,
  zulip: siZulip,
} satisfies Record<string, SimpleIcon>;

export type SimpleBrandId = keyof typeof simple;
export type BrandId = SimpleBrandId | OfficialBrandId;
export type { OfficialBrandId };

/** Shown while an official mark is missing. Never a made-up logo. */
const kindFallback: Record<BrandKind, LucideIcon> = {
  model: Bot,
  cloud: Cloud,
  chat: MessageSquare,
  identity: KeyRound,
  devops: Workflow,
  language: Code,
  editor: Code,
  email: Mail,
};

const isOfficial = (b: BrandId): b is OfficialBrandId => b in officialBrands;

export function brandTitle(b: BrandId): string {
  return isOfficial(b) ? officialBrands[b].title : simple[b].title;
}

export const brandIds = [...Object.keys(simple), ...Object.keys(officialBrands)] as BrandId[];

/** Relative luminance of a #rrggbb hex, 0–1. */
function luminance(hex: string) {
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export interface BrandIconProps {
  /** The product. Leave undefined to show `fallback` (an unknown or user-defined product). */
  brand?: BrandId;
  /**
   * "color" (default): the brand's own colours, for pickers, connection cards and the marketplace.
   * "mono": currentColor, for dense rows, nav and badges.
   * Dark marks (GitHub, Anthropic, Ollama, X) always use currentColor in dark mode.
   */
  tone?: "color" | "mono";
  /** Accessible name. Omit when the product's name is printed next to the mark. */
  title?: string;
  /** lucide icon for an unknown product, e.g. Server for a custom OpenAI-compatible URL. */
  fallback?: LucideIcon;
  className?: string;
}

export function BrandIcon({ brand, tone = "color", title, fallback, className }: BrandIconProps) {
  const a11y = title ? { role: "img", "aria-label": title } : { "aria-hidden": true };
  const box = cn("inline-block size-4 shrink-0", className);

  if (!brand) {
    const Icon = fallback ?? Server;
    return <Icon className={cn("size-4 shrink-0 text-muted-foreground", className)} {...a11y} />;
  }

  if (isOfficial(brand)) {
    const m = officialBrands[brand];
    if (!m.src) {
      const Icon = fallback ?? kindFallback[m.kind] ?? Building2;
      return <Icon className={cn("size-4 shrink-0 text-muted-foreground", className)} data-brand-missing={brand} {...a11y} />;
    }
    if (m.mono || tone === "mono") {
      // Single-colour mark (or mono requested): the SVG is a mask filled with currentColor.
      const mask = `url("${m.src}")`;
      const style: CSSProperties = { maskImage: mask, WebkitMaskImage: mask, maskSize: "contain", WebkitMaskSize: "contain", maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat", maskPosition: "center", WebkitMaskPosition: "center" };
      if (!m.mono && tone === "mono") {
        // Multi-colour marks keep their colours even in mono rows: brands don't allow recolouring.
        return <OfficialImg m={m} className={box} a11y={a11y} />;
      }
      return <span className={cn(box, "bg-current")} style={style} {...a11y} />;
    }
    return <OfficialImg m={m} className={box} a11y={a11y} />;
  }

  const icon = simple[brand];
  const lum = luminance(icon.hex);
  // Near-black marks switch to currentColor in dark mode; near-white ones in light mode.
  const fill = tone === "mono" ? "fill-current" : lum < 0.06 ? "fill-(--brand) dark:fill-current" : lum > 0.85 ? "fill-current dark:fill-(--brand)" : "fill-(--brand)";
  return (
    <svg viewBox="0 0 24 24" className={box} style={{ "--brand": `#${icon.hex}` } as CSSProperties} {...a11y}>
      {title && <title>{title}</title>}
      <path d={icon.path} className={fill} />
    </svg>
  );
}

function OfficialImg({ m, className, a11y }: { m: { title: string; src?: string; srcDark?: string }; className: string; a11y: Record<string, unknown> }) {
  const alt = "aria-label" in a11y ? m.title : "";
  if (m.srcDark) {
    return (
      <>
        <img src={m.src} alt={alt} className={cn(className, "object-contain dark:hidden")} draggable={false} />
        <img src={m.srcDark} alt={alt} className={cn(className, "hidden object-contain dark:inline-block")} draggable={false} />
      </>
    );
  }
  return <img src={m.src} alt={alt} className={cn(className, "object-contain")} draggable={false} />;
}

// ── Name → brand ───────────────────────────────────────────────────────────
// For screens that only have a display name or an id ("GitHub", "anthropic/claude-sonnet-5-5",
// "TypeScript"). Order matters: the first match wins.
const rules: [RegExp, BrandId][] = [
  [/claude/i, "claude"],
  [/anthropic/i, "anthropic"],
  [/^openai|gpt-|\bo[1-9]\b|chatgpt|codex/i, "openai"],
  [/gemini/i, "googlegemini"],
  [/vertex/i, "vertexai"],
  [/bedrock/i, "bedrock"],
  [/mistral|codestral/i, "mistralai"],
  [/deepseek/i, "deepseek"],
  // The model before its host: "ollama/qwen3-coder:30b" is Qwen, as "anthropic/claude-…" is Claude.
  [/qwen/i, "qwen"],
  [/ollama/i, "ollama"],
  // llama.cpp (a runtime) before Meta's Llama models.
  [/llama\.cpp|llamacpp|ggml/i, "llamacpp"],
  // Meta's Llama models, not llama.cpp (a runtime): "meta-llama/…", "llama-4", "Llama 3.3".
  [/meta-llama|\bllama[-\s]?\d/i, "meta"],
  [/lm ?studio/i, "lmstudio"],
  [/vllm/i, "vllm"],
  [/localai/i, "localai"],
  [/^jan$|jan\.ai/i, "jan"],
  [/openrouter/i, "openrouter"],
  [/hugging ?face/i, "huggingface"],
  [/groq/i, "groq"],
  [/together/i, "togetherai"],
  [/fireworks/i, "fireworks"],
  [/cerebras/i, "cerebras"],
  [/\bxai\b|grok/i, "xai"],
  [/perplexity/i, "perplexity"],
  [/azure ?devops|\bado\b/i, "azuredevops"],
  [/entra/i, "entra"],
  [/microsoft teams|ms teams|^teams$/i, "microsoftteams"],
  [/azure/i, "azure"],
  [/microsoft/i, "microsoft"],
  [/aws|amazon/i, "aws"],
  [/github ?actions/i, "githubactions"],
  [/copilot/i, "githubcopilot"],
  [/github/i, "github"],
  [/gitlab/i, "gitlab"],
  [/forgejo/i, "forgejo"],
  [/codeberg/i, "codeberg"],
  [/gitea/i, "gitea"],
  [/bitbucket/i, "bitbucket"],
  [/google ?chat/i, "googlechat"],
  [/google ?cloud|gcp/i, "googlecloud"],
  [/gmail/i, "gmail"],
  [/google/i, "google"],
  [/slack/i, "slack"],
  [/discord/i, "discord"],
  [/mattermost/i, "mattermost"],
  [/telegram/i, "telegram"],
  [/zulip/i, "zulip"],
  [/rocket\.?chat/i, "rocketchat"],
  [/matrix/i, "matrix"],
  [/jira/i, "jira"],
  [/linear/i, "linear"],
  [/confluence/i, "confluence"],
  [/notion/i, "notion"],
  [/trello/i, "trello"],
  [/asana/i, "asana"],
  [/shortcut/i, "shortcut"],
  [/pagerduty/i, "pagerduty"],
  [/opsgenie/i, "opsgenie"],
  [/sentry/i, "sentry"],
  [/datadog/i, "datadog"],
  [/grafana/i, "grafana"],
  [/okta/i, "okta"],
  [/keycloak/i, "keycloak"],
  [/authentik/i, "authentik"],
  [/auth0/i, "auth0"],
  [/oidc|openid/i, "openid"],
  [/passkey|webauthn/i, "webauthn"],
  [/cursor/i, "cursor"],
  [/windsurf/i, "windsurf"],
  [/cline/i, "cline"],
  [/vs ?code|visual studio code/i, "vscode"],
  [/jetbrains|intellij/i, "jetbrains"],
  [/neovim/i, "neovim"],
  [/\bmcp\b|model context protocol/i, "mcp"],
  [/typescript|\bts\b|tsx/i, "typescript"],
  [/javascript|\bjs\b|jsx|node\.?js/i, "javascript"],
  [/python|\bpy\b/i, "python"],
  [/\bgo\b|golang/i, "go"],
  [/\brust\b/i, "rust"],
  [/kotlin/i, "kotlin"],
  [/java/i, "java"],
  [/c#|csharp|\.net\b|dotnet/i, "csharp"],
  [/c\+\+|cpp|c\/c\+\+/i, "cplusplus"],
  [/^c$/i, "c"],
  [/rails/i, "rails"],
  [/ruby/i, "ruby"],
  [/php|laravel/i, "php"],
  [/swift/i, "swift"],
  [/\bscala\b/i, "scala"],
  [/elixir/i, "elixir"],
  [/dart|flutter/i, "dart"],
  [/zig/i, "zig"],
  [/\blua\b/i, "lua"],
  [/shell|bash|\bsh\b|zsh/i, "gnubash"],
  [/terraform|\.tf\b|hcl/i, "terraform"],
  [/\bhelm\b/i, "helm"],
  [/docker/i, "docker"],
  [/k8s|kubernetes/i, "kubernetes"],
  [/ansible/i, "ansible"],
  [/postgres/i, "postgresql"],
  [/mysql/i, "mysql"],
  [/sqlite/i, "sqlite"],
  [/mongo/i, "mongodb"],
  [/redis/i, "redis"],
  [/prisma/i, "prisma"],
  [/graphql/i, "graphql"],
  [/react/i, "react"],
  [/next\.?js/i, "nextdotjs"],
  [/vue/i, "vue"],
  [/svelte/i, "svelte"],
  [/django/i, "django"],
  [/spring/i, "spring"],
  [/stripe/i, "stripe"],
  [/css/i, "css"],
  [/ya?ml/i, "yaml"],
  [/markdown|\.md\b/i, "markdown"],
  [/json/i, "json"],
  [/resend/i, "resend"],
  [/cloudflare/i, "cloudflare"],
  [/vercel/i, "vercel"],
  [/nvidia|\bnim\b/i, "nvidia"],
  [/replicate/i, "replicate"],
  [/apple|macos|keychain/i, "apple"],
  [/linux/i, "linux"],
  [/homebrew|brew/i, "homebrew"],
  [/\bbun\b/i, "bun"],
  [/deno/i, "deno"],
  [/tailscale/i, "tailscale"],
  [/^x$|twitter/i, "x"],
  [/playwright/i, "playwright"],
  [/\bkeda\b/i, "keda"],
  [/postmark/i, "postmark"],
  [/sendgrid/i, "sendgrid"],
  [/mailjet/i, "mailjet"],
  [/mailgun/i, "mailgun"],
  [/brevo|sendinblue/i, "brevo"],
  [/sparkpost/i, "sparkpost"],
];

/** Best-guess brand for a product name or id; undefined when it isn't a known product. */
// Generic protocols and tools with no brand of their own: show a lucide icon instead.
const noBrand = /openai-compatible|\bsmtp\b|webhook/i;

export function guessBrand(name: string | undefined | null): BrandId | undefined {
  if (!name || noBrand.test(name)) return undefined;
  for (const [re, id] of rules) if (re.test(name)) return id;
  return undefined;
}
