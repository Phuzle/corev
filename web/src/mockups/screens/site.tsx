import {
  ArrowRight,
  BookOpen,
  Bot,
  Building2,
  Check,
  Copy,
  Cpu,
  Eye,
  GitPullRequest,
  Languages,
  Lock,
  MessageSquare,
  ScanSearch,
  ShieldCheck,
  SlidersHorizontal,
  User,
  Workflow,
} from "lucide-react";
import { toast } from "sonner";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentLogo, LogoMark } from "../brand/logos";
import { Monogram } from "../kit";
import { SiteFooter, SiteHeader } from "./site-chrome";


const features = [
  { icon: Bot, title: "Agents, not one prompt", body: "A Lead plans the work, specialists for correctness, security, performance, tests and more review in parallel, and a verifier drops what doesn't hold up." },
  { icon: Workflow, title: "Agent groups you can draw", body: "Quick, Standard and Deep to start. Or lay out your own stages: plan, review, language router, verify, summarize. Fan out per chunk." },
  { icon: Languages, title: "Language edge cases", body: "A router spawns one agent per language in the diff, each with an edge-case checklist for TypeScript, Go, Python, SQL, Terraform and 11 more." },
  { icon: BookOpen, title: "Skills", body: "20 built-in skills, from statecharts to data migrations, in the Agent Skills format. Add your own, or keep them in the repo." },
  { icon: Cpu, title: "Any model, local too", body: "Anthropic, OpenAI, Gemini, Bedrock, Vertex, OpenRouter, Groq, or Ollama, LM Studio, llama.cpp and vLLM when code must not leave the machine." },
  { icon: GitPullRequest, title: "Every git host", body: "GitHub (and GitHub Apps), GitLab, Gitea and Forgejo, Bitbucket, Azure DevOps, and plain local git." },
  { icon: SlidersHorizontal, title: "Policies with locks", body: "Set defaults or lock them per org, team or repo: which agents run, effort, models, budgets, whether anything may post." },
  { icon: MessageSquare, title: "Slack and the rest", body: "@corev review in Slack, Teams or Discord. Findings to Jira or Linear. Alerts by email, chat or signed webhooks." },
];

const hosts: [string, string][] = [["GitHub", "GH"], ["GitLab", "GL"], ["Gitea", "GT"], ["Forgejo", "FJ"], ["Bitbucket", "BB"], ["Azure DevOps", "AZ"], ["Local git", "LG"]];
const models = ["Anthropic", "OpenAI", "Gemini", "Bedrock", "Vertex", "OpenRouter", "Groq", "Ollama", "LM Studio", "llama.cpp", "vLLM"];

const editionRows: [string, string, string][] = [
  ["Who", "You, on your laptop or server", "A team server people sign in to"],
  ["Sign-in", "None, or a passphrase", "GitHub, GitLab, Slack, OIDC, email link"],
  ["Tenants", "Isolated workspaces", "Organizations, teams, members"],
  ["Policies", "Workspace and repo", "Instance, org, team and repo, with locks"],
  ["Limits & guardrails", "Yes", "Yes, plus per team and member, IP allowlist"],
  ["Audit log", "—", "Append-only, per org"],
  ["Agents, skills, connectors, hosts", "All", "All, with RBAC"],
];

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
}

export default function Site() {
  return (
    <div className="min-h-svh bg-background pb-16">
      <SiteHeader current="home" />

      <main>
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-14 pb-16 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-20">
          <div className="space-y-6">
            <Badge variant="outline" className="gap-1.5">
              <span className="size-1.5 rounded-full bg-amber-500" /> Open source · MIT · not released yet
            </Badge>
            <h1 className="font-heading text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl lg:text-6xl">AI code review you run yourself.</h1>
            <p className="max-w-xl text-lg text-muted-foreground">
              corev puts a team of review agents on your pull requests, with the models you choose, local ones included. It comments with what it found. It never approves.
            </p>
            <div className="flex flex-wrap gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={0}>
                    <Button size="lg" disabled>
                      Install · coming soon
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>No release yet. Watch the repo to hear when it ships.</TooltipContent>
              </Tooltip>
              <Button size="lg" variant="outline" onClick={() => scrollTo("how")}>
                How it works <ArrowRight />
              </Button>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <User className="size-4" /> Personal: one binary, no account
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Building2 className="size-4" /> Enterprise: SSO, teams, RBAC
              </span>
            </div>
          </div>
          <HeroVisual />
        </section>

        {/* Works with */}
        <section className="border-y bg-muted/30">
          <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:px-6 md:grid-cols-2">
            <div className="space-y-3">
              <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Git hosts</div>
              <div className="flex flex-wrap gap-2">
                {hosts.map(([h, short]) => (
                  <Badge key={h} variant="outline" className="h-7 gap-1.5 bg-background px-2.5">
                    <Monogram text={short} size="sm" className="size-4 text-[7px]" /> {h}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="space-y-3">
              <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Models</div>
              <div className="flex flex-wrap gap-2">
                {models.map((m) => (
                  <Badge key={m} variant="outline" className="h-7 bg-background px-2.5">
                    {m}
                  </Badge>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6">
          <SectionTitle kicker="Features" title="A reviewer you can shape" body="Everything is a setting you can see: which agents run, what they read, which model they use, and whether anything gets posted." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {features.map((f) => (
              <Card key={f.title} size="sm">
                <CardHeader>
                  <span className="mb-2 flex size-9 items-center justify-center rounded-lg border bg-muted">
                    <f.icon className="size-4" />
                  </span>
                  <CardTitle>{f.title}</CardTitle>
                  <CardDescription className="leading-relaxed">{f.body}</CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-16 border-y bg-muted/30">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <SectionTitle kicker="How it works" title="From a link to comments on the PR" body="Paste a link, mention @corev in Slack, comment @corev review, or let it pick up new PRs. Then:" />
            <ol className="grid gap-4 md:grid-cols-5">
              {[
                { icon: ScanSearch, t: "Plan", d: "Lead splits the change into chunks and picks specialists by language and path." },
                { icon: Bot, t: "Review", d: "Specialists and language agents work in parallel with read-only tools." },
                { icon: Eye, t: "Verify", d: "Each finding is re-checked against the code. False positives and duplicates go." },
                { icon: MessageSquare, t: "You decide", d: "Edit, include or reject. Post after you approve, or keep it in corev." },
                { icon: GitPullRequest, t: "Post", d: "Inline comments under a header that says AI agents wrote them." },
              ].map((s, i) => (
                <li key={s.t}>
                  <Card size="sm" className="h-full">
                    <CardHeader>
                      <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="flex size-6 items-center justify-center rounded-full border bg-background font-mono">{i + 1}</span>
                        <s.icon className="size-4" />
                      </div>
                      <CardTitle>{s.t}</CardTitle>
                      <CardDescription className="leading-relaxed">{s.d}</CardDescription>
                    </CardHeader>
                  </Card>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Editions */}
        <section id="editions" className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6">
          <SectionTitle kicker="Editions" title="Two builds, one codebase" body="The team features live in a separate build, so the personal one stays small." />
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <User className="size-4" /> corev
                </CardTitle>
                <CardDescription>For you, on your laptop or your own server.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {["No account; an optional passphrase locks the vault", "Isolated workspaces, e.g. personal and a client", "Every agent, skill, connector and git host", "Binds to 127.0.0.1 unless a passphrase is set"].map((x) => (
                    <li key={x} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {x}
                    </li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter>
                <code className="rounded bg-muted px-2 py-1 font-mono text-xs">brew install phuzle/corev/corev</code>
              </CardFooter>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="size-4" /> corev-enterprise
                </CardTitle>
                <CardDescription>A team server people sign in to.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {["Sign in with GitHub, GitLab, Slack, OIDC or an email link", "Organizations, teams, five roles, invites", "Policies per org, team and repo, with locks", "Budgets, guardrails and an append-only audit log"].map((x) => (
                    <li key={x} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {x}
                    </li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter>
                <code className="rounded bg-muted px-2 py-1 font-mono text-xs">docker run ghcr.io/phuzle/corev-enterprise</code>
              </CardFooter>
            </Card>
          </div>
          <Card className="mt-4 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4" />
                  <TableHead>Personal</TableHead>
                  <TableHead className="pr-4">Enterprise</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {editionRows.map(([k, p, e]) => (
                  <TableRow key={k}>
                    <TableCell className="pl-4 font-medium whitespace-normal">{k}</TableCell>
                    <TableCell className="whitespace-normal text-muted-foreground">{p}</TableCell>
                    <TableCell className="pr-4 whitespace-normal text-muted-foreground">{e}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </section>

        {/* Install */}
        <section id="install" className="scroll-mt-16 border-y bg-muted/30">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.2fr]">
            <div className="space-y-4">
              <Badge variant="outline" className="gap-1.5">
                <span className="size-1.5 rounded-full bg-amber-500" /> Coming soon
              </Badge>
              <h2 className="font-heading text-3xl font-semibold tracking-tight">Install</h2>
              <p className="text-muted-foreground">There's no release yet. These are the commands you'll use once there is. Watch the repo on GitHub to hear about the first one.</p>
              <Button variant="outline" onClick={() => toast("Opens github.com/phuzle/corev")}>
                <Eye /> Watch releases
              </Button>
            </div>
            <Card className="gap-0 py-0">
              <Tabs defaultValue="brew">
                <div className="overflow-x-auto border-b px-3 pt-3">
                  <TabsList variant="line">
                    <TabsTrigger value="brew">Homebrew</TabsTrigger>
                    <TabsTrigger value="script">Script</TabsTrigger>
                    <TabsTrigger value="scoop">Scoop</TabsTrigger>
                    <TabsTrigger value="docker">Docker</TabsTrigger>
                  </TabsList>
                </div>
                {[
                  ["brew", "brew tap phuzle/corev https://github.com/phuzle/corev\nbrew install corev\ncorev serve"],
                  ["script", "curl -fsSL https://corev.phuzle.com/install.sh | sh\ncorev serve"],
                  ["scoop", "scoop bucket add corev https://github.com/phuzle/corev\nscoop install corev"],
                  ["docker", "docker run -p 4985:4985 \\\n  -v corev:/var/lib/corev \\\n  -e COREV_MASTER_KEY_FILE=/run/secrets/corev \\\n  ghcr.io/phuzle/corev-enterprise"],
                ].map(([k, code]) => (
                  <TabsContent key={k} value={k} className="relative">
                    <pre className="overflow-x-auto p-4 font-mono text-xs leading-6 text-muted-foreground">
                      {code.split("\n").map((l, i) => (
                        <div key={i}>
                          <span className="mr-3 select-none opacity-40">$</span>
                          {l}
                        </div>
                      ))}
                    </pre>
                    <Button size="icon-sm" variant="ghost" className="absolute top-2 right-2" aria-label="Copy" disabled>
                      <Copy />
                    </Button>
                  </TabsContent>
                ))}
              </Tabs>
            </Card>
          </div>
        </section>

        {/* Security */}
        <section id="security" className="mx-auto max-w-6xl scroll-mt-16 px-4 py-20 sm:px-6">
          <SectionTitle kicker="Security" title="Built so tenants can't see each other" body="Isolation is a requirement, not a setting. The threat model is in the docs." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { icon: Lock, t: "Encrypted secrets", d: "AES-256-GCM with a key per tenant. The API never returns a secret; the UI can only replace one." },
              { icon: Cpu, t: "A process per tenant", d: "Each workspace or org runs in its own worker with a scrubbed environment and its own HOME." },
              { icon: ShieldCheck, t: "Read-only agents", d: "Agents can list, read and search. No shell, no network. PR content is treated as data." },
              { icon: BookOpen, t: "Skills from the base branch", d: "Repo skills are read from the base branch, so a PR can't slip in its own instructions." },
              { icon: Eye, t: "Redaction before the model", d: "Keys, tokens and emails are masked before anything is sent, and never stored in prompts." },
              { icon: MessageSquare, t: "Comments only", d: "corev never approves, requests changes or votes, and every post says AI agents wrote it." },
            ].map((x) => (
              <div key={x.t} className="flex gap-3">
                <x.icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="space-y-1">
                  <div className="font-medium">{x.t}</div>
                  <p className="text-sm leading-relaxed text-muted-foreground">{x.d}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
          <h2 className="mb-4 font-heading text-2xl font-semibold tracking-tight">Questions</h2>
          <Accordion type="single" collapsible className="rounded-xl border px-4">
            {[
              ["Does corev approve pull requests?", "No. It only comments. It never approves, requests changes or votes, on any host."],
              ["Can I use it without an API key?", "Yes. Point it at Ollama, LM Studio, llama.cpp or vLLM and your code never leaves the machine."],
              ["What does it cost?", "corev is MIT licensed and free. You pay your model provider, if you use a hosted one. corev shows an estimate before each run and stops at your budget."],
              ["Which edition do I need?", "If it's just you, corev. If people need to sign in, with teams and roles, corev-enterprise."],
            ].map(([q, a]) => (
              <AccordionItem key={q} value={q}>
                <AccordionTrigger>{q}</AccordionTrigger>
                <AccordionContent className="text-muted-foreground">{a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function SectionTitle({ kicker, title, body }: { kicker: string; title: string; body: string }) {
  return (
    <div className="mb-10 max-w-2xl space-y-3">
      <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{kicker}</div>
      <h2 className="font-heading text-3xl font-semibold tracking-tight">{title}</h2>
      <p className="text-muted-foreground">{body}</p>
    </div>
  );
}

function HeroVisual() {
  const lanes = [
    { a: "Correctness", p: 100, s: "3 found" },
    { a: "Security", p: 100, s: "2 found" },
    { a: "TypeScript edge cases", p: 100, s: "1 found" },
    { a: "Verify", p: 70, s: "running" },
  ];
  return (
    <div className="relative">
      <Card className="relative z-10">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Monogram text="GH" size="sm" /> acme/payments#482
          </CardTitle>
          <CardDescription>Payments strict · 8 agents · $0.31 of $2.00</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5 pb-3">
          {lanes.map((l) => (
            <div key={l.a} className="grid grid-cols-[9rem_1fr_4.5rem] items-center gap-3 text-xs">
              <span className="truncate font-medium">{l.a}</span>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className={`h-full rounded-full ${l.p === 100 ? "bg-emerald-500" : "bg-sky-500"}`} style={{ width: `${l.p}%` }} />
              </div>
              <span className="text-right text-muted-foreground">{l.s}</span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card size="sm" className="relative z-20 -mt-2 ml-6 shadow-lg sm:ml-12">
        <CardContent className="space-y-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="flex size-5 items-center justify-center rounded-full bg-foreground text-background">
              <LogoMark id={currentLogo} size={12} tone="brand" />
            </span>
            <span className="font-medium">corev[bot]</span>
            <span className="text-muted-foreground">commented on src/webhooks/retry.ts:57</span>
          </div>
          <div className="rounded-md border-l-2 border-foreground/40 bg-muted/60 p-2 text-muted-foreground">
            <strong className="text-foreground">AI review by corev.</strong> Written by AI agents, not a person. It only comments.
          </div>
          <p>
            <Badge className="mr-1.5 bg-amber-500/15 text-amber-700 dark:text-amber-400">major</Badge>
            The retry loop never ends when <code className="rounded bg-muted px-1 font-mono">maxAttempts</code> is 0.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
