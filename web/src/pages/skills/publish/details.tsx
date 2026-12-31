// Step 2: who publishes it, the version, licence, category and changelog. And the small dialog
// that connects the person's own GitHub account.
import { PUBLISH_LICENCES, type PublishAccount, type PublishState, SKILL_CATEGORIES } from "@shared/skill-publish";
import { Bot, BookOpen, Building2, ExternalLink, Globe, KeyRound, Scale, Store, Tag, User } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Code } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { languageName } from "../lib";
import { LangIcon } from "../parts";
import { CategoryIcon, versionProblem, wholeVersion, type Work } from "./lib";

export function DetailsStep({ s, w, set, last, account }: { s: PublishState; w: Work; set: (p: Partial<Work>) => void; last: number | undefined; account: ReactNode }) {
  const bad = versionProblem(w, last);
  const login = s.account?.login.toLowerCase();
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-6">
        {account}
        <Card>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="pub-publisher">
                  <User className="size-4 text-muted-foreground" /> Publish as
                </FieldLabel>
                <Select value={w.publisher} onValueChange={(publisher) => set({ publisher, version: String((s.last[publisher] ?? 0) + 1) })} disabled={!s.publishers.length}>
                  <SelectTrigger id="pub-publisher" className="w-full sm:w-64">
                    <SelectValue placeholder="Connect GitHub first" />
                  </SelectTrigger>
                  <SelectContent>
                    {s.publishers.map((p) => (
                      <SelectItem key={p} value={p}>
                        {p === login ? <User /> : <Building2 />} {p}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>Your GitHub name, or an organization you are a public member of. People install the skill as {w.publisher || "you"}/{s.skill.name}.</FieldDescription>
              </Field>

              <Field data-invalid={!!bad || undefined}>
                <FieldLabel htmlFor="pub-version">
                  <Tag className="size-4 text-muted-foreground" /> Version
                </FieldLabel>
                <div>
                  <Input id="pub-version" className="w-28 font-mono" inputMode="numeric" value={w.version} onChange={(e) => set({ version: e.target.value })} aria-invalid={!!bad} />
                </div>
                {bad ? (
                  <FieldError>{bad}</FieldError>
                ) : (
                  <FieldDescription>
                    {last ? (
                      <>
                        Last published: <span className="font-mono">v{last}</span>. Each release takes a higher whole number.
                      </>
                    ) : (
                      "A whole number. Each release takes a higher one."
                    )}
                  </FieldDescription>
                )}
              </Field>

              <FieldSet>
                <FieldLegend variant="label" className="flex items-center gap-2">
                  <Scale className="size-4 text-muted-foreground" /> Licence
                </FieldLegend>
                <FieldDescription>
                  What others may do with it. It goes into the published SKILL.md as <Code>license</Code>.
                </FieldDescription>
                <RadioGroup value={w.licence} onValueChange={(licence) => set({ licence })} className="grid-cols-1 sm:grid-cols-2">
                  {PUBLISH_LICENCES.map((o) => (
                    <FieldLabel key={o.id} htmlFor={`lic-${o.id}`}>
                      <Field orientation="horizontal">
                        <RadioGroupItem value={o.id} id={`lic-${o.id}`} />
                        <FieldContent className="min-w-0">
                          <FieldTitle>
                            <span className="font-mono">{o.id}</span>
                            {o.id === "MIT" && <Badge variant="secondary">Default</Badge>}
                          </FieldTitle>
                          <FieldDescription>{o.note}</FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                  ))}
                </RadioGroup>
              </FieldSet>

              <Field>
                <FieldLabel htmlFor="pub-category">Category</FieldLabel>
                <Select value={w.category} onValueChange={(category) => set({ category })}>
                  <SelectTrigger id="pub-category" className="w-full sm:w-64">
                    <SelectValue placeholder="Pick one" />
                  </SelectTrigger>
                  <SelectContent>
                    {SKILL_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        <CategoryIcon category={c} /> {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>Helps people find it.</FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="pub-changelog">What's in {wholeVersion(w.version) ? `version ${w.version.trim()}` : "this version"}</FieldLabel>
                <Textarea id="pub-changelog" rows={5} maxLength={4000} className="font-mono text-xs md:text-xs" placeholder={"- Checks that totals stay in integer cents.\n- Covers TypeScript and Go."} value={w.changelog} onChange={(e) => set({ changelog: e.target.value })} />
                <FieldDescription>Markdown. It opens the pull request's description. Anyone can read it.</FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>
      </div>

      <Card size="sm" className="h-fit">
        <CardHeader>
          <CardTitle>How it's listed</CardTitle>
          <CardDescription>In {s.repo.name}, after the pull request merges.</CardDescription>
          <CardAction>
            <Store className="size-4 text-muted-foreground" />
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <BookOpen className="size-4 text-muted-foreground" />
              <span className="font-mono text-sm font-medium break-all">
                {w.publisher || "you"}/{s.skill.name}
              </span>
              <Badge variant="outline" className="font-mono">
                {wholeVersion(w.version) ? `v${w.version.trim()}` : "?"}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">{s.skill.description}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {w.category && (
              <Badge variant="outline" className="font-normal">
                <CategoryIcon category={w.category} /> {w.category}
              </Badge>
            )}
            <Badge variant="outline" className="font-normal">
              <Scale /> {w.licence}
            </Badge>
            {s.skill.languages.map((l) => (
              <Badge key={l} variant="outline" className="font-normal">
                <LangIcon id={l} /> {languageName(l)}
              </Badge>
            ))}
          </div>
          <div className="space-y-1 text-xs text-muted-foreground">
            {s.skill.agents.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Bot className="size-3.5" /> {s.skill.agents.join(", ")}
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <Globe className="size-3.5" /> Everyone can read it
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export function ConnectDialog({ ws, name, repo, open, onOpenChange }: { ws: string; name: string; repo: PublishState["repo"]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const change = (o: boolean) => {
    setToken("");
    setError(null);
    onOpenChange(o);
  };
  const connect = useWsMutation(ws, () => api<PublishAccount>(wsPath(ws, "/skill-publish/account"), { method: "PUT", body: { token: token.trim() } }), {
    invalidate: [["skill-publish", name]],
    success: (a) => `Connected @${a.login}`,
    silentError: true,
    onSuccess: () => change(false),
    onError: (e) => setError(e.message),
  });
  const make = `${new URL(repo.url).origin}/settings/tokens/new?scopes=public_repo&description=corev%20skill%20publishing`;
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BrandIcon brand="github" className="size-5" /> Connect your GitHub account
          </DialogTitle>
          <DialogDescription>corev forks {repo.name} to your account and opens the pull request as you. It uses the token for nothing else, and only when you publish.</DialogDescription>
        </DialogHeader>
        <form
          id="connect-github"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (token.trim()) connect.mutate();
          }}
        >
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="gh-token">
              <KeyRound className="size-4 text-muted-foreground" /> Personal access token
            </FieldLabel>
            <Input id="gh-token" type="password" autoComplete="off" spellCheck={false} className="font-mono" value={token} onChange={(e) => setToken(e.target.value)} aria-invalid={!!error} />
            {error && <FieldError>{error}</FieldError>}
            <FieldDescription>
              A classic token with only the <Code>public_repo</Code> scope.{" "}
              <a href={make} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1">
                Make one on GitHub <ExternalLink className="size-3" />
              </a>
              . corev stores it encrypted and never shows it again.
            </FieldDescription>
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => change(false)}>
            Cancel
          </Button>
          <Button type="submit" form="connect-github" disabled={!token.trim() || connect.isPending}>
            {connect.isPending ? <Spinner /> : <BrandIcon brand="github" tone="mono" />} Connect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
