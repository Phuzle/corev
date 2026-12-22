import { Link, useParams } from "@tanstack/react-router";
import { BookOpen, CircleCheck, CircleX, Copy, ExternalLink, FlaskConical, Info, KeyRound, ListChecks, Lock, Server, ShieldCheck, SquareTerminal, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { Code, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWsQuery } from "@/lib/client";
import { cn } from "@/lib/utils";

// Integrations → CI: copyable setup for running `corev review` from GitHub Actions, GitLab CI
// or any pipeline, filled in with this server's URL and this workspace. The files live in the
// repo's ci/ folder; the CLI is src/cli/review.ts. Nothing here is stored: CI calls corev with
// an API token, like any other API client.

const FAIL_POLICY = "ci.fail_jobs";
const CI_DOCS = "https://github.com/phuzle/corev/tree/main/ci";

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success("Copied", { description: label }),
    () => toast.error("Couldn't copy"),
  );
}

function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`Copy ${label}`} className={className} onClick={() => copy(text, label)}>
          <Copy />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Copy</TooltipContent>
    </Tooltip>
  );
}

/** A block of code with a copy button in its corner. */
function Snippet({ code, label, file }: { code: string; label: string; file?: string }) {
  return (
    <div className="relative min-w-0 overflow-hidden rounded-lg border bg-muted/40">
      <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span className="truncate font-mono">{file ?? label}</span>
        <CopyButton text={code} label={label} className="ml-auto" />
      </div>
      <pre className="max-h-[28rem] overflow-auto p-3 font-mono text-xs leading-relaxed">{code}</pre>
    </div>
  );
}

function Step({ n, title, icon, description, children, footer }: { n: number; title: string; icon: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{n}</span>
          <span className="flex text-muted-foreground [&_svg]:size-4">{icon}</span>
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="min-w-0 space-y-3 text-sm">{children}</CardContent>
      {footer && <CardFooter className="flex-wrap gap-2">{footer}</CardFooter>}
    </Card>
  );
}

const githubWorkflow = (ws: string) => `name: corev review

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  contents: read

concurrency:
  group: corev-review-\${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    # Forks and Dependabot get no secrets: skip them instead of failing.
    if: github.event.pull_request.draft == false && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 40
    steps:
      - uses: phuzle/corev/ci/github-action@COREV_COMMIT_SHA # pin to a corev commit
        with:
          server: \${{ vars.COREV_SERVER }}
          token: \${{ secrets.COREV_TOKEN }}
          workspace: ${ws}
          fail-on: critical
          post: "false"
          version: v0.1.0 # a corev release, or corev-path: a binary on the runner
`;

const gitlabInclude = (server: string, ws: string) => `include:
  - project: phuzle/corev # or your own copy of the template
    ref: COREV_COMMIT_SHA # pin to a corev commit or tag
    file: ci/gitlab/corev.gitlab-ci.yml

variables:
  COREV_SERVER: ${server}
  COREV_WORKSPACE: ${ws}
  COREV_VERSION: v0.1.0 # a corev release, or COREV_BIN: a binary in your image
  COREV_FAIL_ON: critical
`;

const cliCommand = (server: string, ws: string) => `export COREV_SERVER=${server}
export COREV_WORKSPACE=${ws}
export COREV_TOKEN=…   # from your CI's secret store

corev review "$PR_URL" --fail-on critical
# --format sarif|json|markdown|codequality --output <file>   --post   --group deep`;

export default function Page() {
  const { ws } = useParams({ strict: false }) as { ws: string };
  const meta = useMeta();
  const enterprise = meta?.edition === "enterprise";
  const word = meta?.tenant_word ?? "workspace";
  const server = typeof window === "undefined" ? "https://corev.example.com" : window.location.origin;
  const host = typeof window === "undefined" ? "" : window.location.hostname;
  const local = /(^|\.)localhost$|^127\.|^\[?::1\]?$/.test(host);
  const policy = useWsQuery<Record<string, { value: unknown; source: string; locked_by?: unknown }>>(ws, "/policy", { key: ["policy", "resolved"] });
  const fail = policy.data?.[FAIL_POLICY];
  const check = enterprise
    ? `COREV_SERVER=${server} COREV_TOKEN=… corev review --check --workspace ${ws}`
    : `corev review --check --workspace ${ws}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <SquareTerminal className="size-5 text-muted-foreground" /> CI
          </span>
        }
        description="Review pull requests from GitHub Actions, GitLab CI or any pipeline with corev review, and fail the job on findings."
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href={CI_DOCS} target="_blank" rel="noreferrer">
              <BookOpen data-icon="inline-start" /> CI docs <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
        }
      />

      {!enterprise && (
        <Alert>
          <Info />
          <AlertTitle>corev Personal serves this computer only</AlertTitle>
          <AlertDescription>
            It has no API tokens, and hosted CI runners can't reach it. <Code>corev review</Code> works here in a terminal or on a self-hosted runner on this computer; for team CI, use corev Enterprise.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <Step
            n={1}
            title={enterprise ? "Make an API token" : "Where corev runs"}
            icon={<KeyRound />}
            description={enterprise ? "A token acts as you in this organization, with only the scopes you pick, and within your teams' repos." : "corev review finds the corev running on this computer by itself."}
            footer={
              enterprise ? (
                <Button size="sm" asChild>
                  <Link to="/w/$ws/tokens" params={{ ws }}>
                    <KeyRound data-icon="inline-start" /> API tokens
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {enterprise ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">Scopes:</span>
                  <Badge variant="secondary"><ShieldCheck /> review.view</Badge>
                  <Badge variant="secondary"><ShieldCheck /> review.run</Badge>
                  <Badge variant="outline"><ShieldCheck /> review.post</Badge>
                  <span className="text-xs text-muted-foreground">(only to post reviews from CI)</span>
                </div>
                <p className="text-muted-foreground">
                  Name it after where it's used (e.g. "GitHub Actions · acme/web") and save it as a secret named <Code>COREV_TOKEN</Code>. It's shown once; corev review never prints it.
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">
                If you set a passphrase, export <Code>COREV_PASSPHRASE</Code> for the command, or unlock corev in the browser first.
              </p>
            )}
            <div className="divide-y rounded-lg border px-3">
              <div className="flex items-center gap-2 py-2">
                <Server className="size-4 text-muted-foreground" />
                <span className="text-muted-foreground">Server</span>
                <span className="ml-auto truncate font-mono text-xs">{server}</span>
                <CopyButton text={server} label="Server URL" />
              </div>
              <div className="flex items-center gap-2 py-2">
                <ListChecks className="size-4 text-muted-foreground" />
                <span className="text-muted-foreground capitalize">{word}</span>
                <span className="ml-auto truncate font-mono text-xs">{ws}</span>
                <CopyButton text={ws} label={`${word} id`} />
              </div>
            </div>
            {enterprise && local && (
              <p className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  CI runners can't reach {host}. Use the address your runners reach, and start corev with <Code>--allow-host=&lt;that name&gt;</Code> so it accepts it.
                </span>
              </p>
            )}
          </Step>

          <Step n={2} title="Add it to your pipeline" icon={<SquareTerminal />} description="Pin corev to a commit you trust. corev fetches the pull request itself: no checkout, no write scopes.">
            <Tabs defaultValue="github">
              <TabsList>
                <TabsTrigger value="github">
                  <BrandIcon brand="githubactions" className="size-4" /> GitHub Actions
                </TabsTrigger>
                <TabsTrigger value="gitlab">
                  <BrandIcon brand="gitlab" className="size-4" /> GitLab CI
                </TabsTrigger>
                <TabsTrigger value="cli">
                  <SquareTerminal /> Any CI
                </TabsTrigger>
              </TabsList>
              <TabsContent value="github" className="space-y-3 pt-2">
                <p className="text-muted-foreground">
                  Settings → Secrets and variables → Actions: secret <Code>COREV_TOKEN</Code>, variable <Code>COREV_SERVER</Code> = <Code>{server}</Code>. Then add:
                </p>
                <Snippet code={githubWorkflow(ws)} label="GitHub workflow" file=".github/workflows/corev-review.yml" />
                <p className="text-xs text-muted-foreground">
                  Runs on <Code>pull_request</Code>, never <Code>pull_request_target</Code>. Add <Code>sarif-file: corev.sarif</Code> and upload it with <Code>github/codeql-action/upload-sarif</Code> (permission <Code>security-events: write</Code>) to see findings in code scanning; <Code>ci/github-action/examples/</Code> has both workflows.
                </p>
              </TabsContent>
              <TabsContent value="gitlab" className="space-y-3 pt-2">
                <p className="text-muted-foreground">
                  Settings → CI/CD → Variables: <Code>COREV_TOKEN</Code>, masked. Then in <Code>.gitlab-ci.yml</Code>:
                </p>
                <Snippet code={gitlabInclude(server, ws)} label="GitLab include" file=".gitlab-ci.yml" />
                <p className="text-xs text-muted-foreground">
                  Runs in merge request pipelines and adds the findings to the merge request's Code Quality widget. Merge request branches are usually unprotected, so keep this token's scopes to reviews.
                </p>
              </TabsContent>
              <TabsContent value="cli" className="space-y-3 pt-2">
                <p className="text-muted-foreground">Any pipeline that can run a binary. The token goes in through the environment, never the command line.</p>
                <Snippet code={cliCommand(server, ws)} label="corev review command" file="shell" />
              </TabsContent>
            </Tabs>
          </Step>

          <Step n={3} title="Test it" icon={<FlaskConical />} description="Checks the server, the token and the workspace, and says what the token may do. It reviews nothing.">
            <Snippet code={check} label="test command" file="shell" />
            <p className="text-xs text-muted-foreground">
              Expect <Code>run yes</Code>. <Code>run no</Code> means the token lacks <Code>review.run</Code>; "refused the token" means it's wrong, expired or revoked.
            </p>
          </Step>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ListChecks className="size-4 text-muted-foreground" /> Exit codes
              </CardTitle>
              <CardDescription>What the job sees from corev review.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableBody>
                  {[
                    { code: 0, icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400", text: "No findings at or over --fail-on, or failing jobs is off." },
                    { code: 1, icon: TriangleAlert, tone: "text-amber-600 dark:text-amber-400", text: "Findings at or over --fail-on (critical by default), when failing jobs is on." },
                    { code: 2, icon: CircleX, tone: "text-destructive", text: "An error: server unreachable, token refused, review failed, posting refused, or timed out." },
                  ].map((r) => (
                    <TableRow key={r.code}>
                      <TableCell className="w-14 align-top">
                        <span className={cn("inline-flex items-center gap-1.5 font-mono font-medium", r.tone)}>
                          <r.icon className="size-4" /> {r.code}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-normal text-muted-foreground">{r.text}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" /> Failing jobs
              </CardTitle>
              <CardDescription>
                <Code>--fail-on</Code> takes critical, major (high), minor (medium), nit (low) or none.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {fail ? (
                <>
                  <div className="flex items-center gap-2">
                    {fail.value === true ? <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> : <CircleX className="size-4 text-muted-foreground" />}
                    <span className="font-medium">{fail.value === true ? `This ${word} lets CI fail jobs` : `Failing jobs is off in this ${word}`}</span>
                    {fail.locked_by ? <Lock className="size-3.5 text-muted-foreground" aria-label="Locked" /> : null}
                  </div>
                  <p className="text-muted-foreground">
                    Policy <Code>{FAIL_POLICY}</Code>, set {fail.source === "default" ? "by default" : `at the ${fail.source} level`}. {fail.value === true ? "Findings at or over --fail-on fail the job." : "The review still runs and prints its findings, and the job passes. To let findings fail it, turn on “Let CI fail jobs on findings” in Policies."}
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">Findings fail a job only when “Let CI fail jobs on findings” is on in Policies. It's off by default.</p>
              )}
            </CardContent>
            {fail && (
              <CardFooter>
                <Button variant="outline" size="sm" asChild>
                  <Link to="/w/$ws/policies" params={{ ws }}>
                    <ShieldCheck data-icon="inline-start" /> Policies
                  </Link>
                </Button>
              </CardFooter>
            )}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Info className="size-4 text-muted-foreground" /> Good to know
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1.5 pl-4 text-sm text-muted-foreground">
                <li>Progress goes to the log; <Code>--format</Code> and <Code>--output</Code> choose what else it writes.</li>
                <li>
                  <Code>--post</Code> posts the review to the pull request. It needs <Code>review.post</Code>, and posting policy still applies.
                </li>
                <li>
                  After <Code>--timeout</Code> (30 min) the job stops waiting; the review keeps running here.
                </li>
                <li>corev isn't released yet: until it is, install a release you published, or point the Action at a binary you built.</li>
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
