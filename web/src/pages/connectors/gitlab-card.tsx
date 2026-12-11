import type { HostIdentity, WorkspaceSettings } from "@shared/connections";
import { KeyRound, Power, Save, Terminal } from "lucide-react";
import { useState } from "react";
import { HostTile } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useSaveSettings } from "./hooks";
import { ActorChoice, IdentityLine, SandboxHint, SecretField } from "./git-hosts-parts";

// ───────────────────────── GitLab ─────────────────────────

export function GitLabCard({ ws, w, who, idLoading, retest, testing }: { ws: string; w: WorkspaceSettings; who: HostIdentity | null | undefined; idLoading: boolean; retest: () => void; testing: boolean }) {
  const save = useSaveSettings(ws);
  const [host, setHost] = useState(w.gitlab.host);
  const [token, setToken] = useState("");
  const [clear, setClear] = useState(false);
  const actor = w.gitlab.actor;
  const dirty = host.trim() !== w.gitlab.host || !!token.trim() || clear;
  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <HostTile host="gitlab" size="lg" />
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              GitLab {actor === "off" && <Badge variant="outline">Off</Badge>}
            </CardTitle>
            <CardDescription className="truncate font-mono text-xs">{w.gitlab.host}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <IdentityLine who={who} loading={idLoading} off={actor === "off"} onRetest={retest} testing={testing} />
        <Field>
          <FieldLabel>Sign in with</FieldLabel>
          <ActorChoice
            name="gl-actor"
            value={actor}
            disabled={save.isPending}
            onChange={(v) => save.mutate({ gitlab: { actor: v } })}
            options={[
              { id: "glab", title: "glab CLI", icon: <Terminal className="size-4 text-muted-foreground" />, body: "Your glab auth login. Reviews post as you." },
              { id: "token", title: "Token", icon: <KeyRound className="size-4 text-muted-foreground" />, body: "A personal, group or project token with the api scope." },
              { id: "off", title: "Off", icon: <Power className="size-4 text-muted-foreground" />, body: "Don't use GitLab in this workspace." },
            ]}
          />
        </Field>
        {actor === "glab" && !w.host_credentials && !who && !idLoading && <SandboxHint ws={ws} cli="glab" />}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              { gitlab: { host: host.trim(), ...(token.trim() ? { token: token.trim(), ...(actor === "glab" ? { actor: "token" } : {}) } : {}), ...(clear ? { clear_token: true } : {}) } },
              {
                onSuccess: () => {
                  setToken("");
                  setClear(false);
                },
              },
            );
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="gl-host">Host</FieldLabel>
              <Input id="gl-host" className="font-mono text-xs" value={host} onChange={(e) => setHost(e.target.value)} placeholder="gitlab.com" />
              <FieldDescription>Works with self-managed GitLab.</FieldDescription>
            </Field>
            <SecretField id="gl-token" label="Token" has={w.gitlab.has_token} placeholder="glpat-…" value={token} onChange={setToken} clear={clear} onClear={setClear} description="Saving a token switches GitLab to it. Stored encrypted; never shown again." />
            <div className="flex justify-end">
              <Button type="submit" variant="outline" disabled={!dirty || save.isPending}>
                {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save connection
              </Button>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
