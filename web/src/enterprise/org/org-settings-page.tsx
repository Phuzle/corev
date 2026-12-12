import type { OrgSettings } from "@shared/orgs";
import type { SignInOptions } from "@shared/signin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Building2, Check, DoorOpen, FolderGit2, Globe, KeyRound, Mail, Network, Plus, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { BrandIcon, type BrandId } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { roleLabel, Tip, useAccess, useOrgSettings, useWs } from "./lib";

// The org's sign-in and access settings (plan §6): its name, the sign-in method members
// must use, the addresses they may connect from, and whether teams scope repos. Who can
// join (domains, auto-join) lives on the Invites page. Sign-in applies these (m6-signin).

const providerBrand = (brand: string): BrandId | undefined => (["github", "gitlab", "slack", "google", "okta", "microsoft", "keycloak", "authentik"].includes(brand) ? (brand as BrandId) : undefined);

/** Same rules as the server: an IPv4 or IPv6 address, optionally with a /prefix. */
function looksLikeCidr(s: string) {
  const [addr, len] = s.split("/");
  if (!addr) return false;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  const max = v4 ? 32 : addr.includes(":") ? 128 : 0;
  if (!max || (v4 && v4.slice(1).some((n) => Number(n) > 255))) return false;
  return len === undefined || (/^\d{1,3}$/.test(len) && Number(len) <= max);
}

export default function OrgSettingsPage() {
  const ws = useWs();
  const access = useAccess(ws).data;
  const owner = !!access?.perms.includes("org.manage");
  const canRead = !!access && (owner || access.perms.includes("members.manage"));
  const settings = useOrgSettings(ws, canRead);
  const org = useWsQuery<{ name: string }>(ws, "", { key: ["settings"] });
  const providers = useQuery({ queryKey: ["auth", "providers"], queryFn: () => api<SignInOptions>("/api/auth/providers"), staleTime: 60_000 }).data;

  const [name, setName] = useState("");
  const [provider, setProvider] = useState("any");
  const [ips, setIps] = useState<string[]>([]);
  const [ipDraft, setIpDraft] = useState("");
  const [scoped, setScoped] = useState(false);
  const [seenOrg, setSeenOrg] = useState(org.data);
  if (org.data && org.data !== seenOrg) {
    setSeenOrg(org.data);
    setName(org.data.name);
  }
  const [seen, setSeen] = useState(settings.data);
  if (settings.data && settings.data !== seen) {
    setSeen(settings.data);
    setProvider(settings.data.required_provider ?? "any");
    setIps(settings.data.ip_allowlist);
    setScoped(settings.data.team_scoped_repos);
  }

  const qc = useQueryClient();
  const rename = useWsMutation(ws, () => api(wsPath(ws), { method: "PATCH", body: { name } }), { invalidate: [["settings"]], success: "Renamed", onSuccess: () => void qc.invalidateQueries({ queryKey: ["meta"] }) });
  const save = useWsMutation(
    ws,
    () => api<OrgSettings>(wsPath(ws, "/org/settings"), { method: "PUT", body: { required_provider: provider === "any" ? null : provider, ip_allowlist: ips, team_scoped_repos: scoped } }),
    { invalidate: [["org"]], success: "Access settings saved" },
  );

  const addIp = () => {
    const v = ipDraft.trim();
    if (!v || ips.includes(v) || !looksLikeCidr(v)) return;
    setIps((x) => [...x, v]);
    setIpDraft("");
  };
  const methods = [...(providers?.buttons ?? []).map((b) => ({ id: b.id, name: b.name, brand: providerBrand(b.brand) })), ...(providers?.email ? [{ id: "email", name: "Email link", brand: undefined }] : [])];
  if (provider !== "any" && !methods.some((m) => m.id === provider)) methods.push({ id: provider, name: `${provider} (not enabled)`, brand: undefined });
  const draftBad = ipDraft.trim() !== "" && !looksLikeCidr(ipDraft.trim());

  return (
    <>
      <PageHeader title="Sign-in & access" description="How members of this organization sign in, where from, and which repos they see. Owners change these; Admins can read them." />

      {!access || (canRead && settings.isPending) ? (
        <RowsSkeleton rows={4} />
      ) : !canRead ? (
        <p className="text-sm text-muted-foreground">You need the members.manage or org.manage permission to see these settings.</p>
      ) : settings.error ? (
        <LoadError what="the access settings" error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="size-4 text-muted-foreground" /> Organization
              </CardTitle>
              <CardDescription>
                Its id is <span className="font-mono text-xs">{ws}</span>. Only an instance admin can delete it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="flex flex-col gap-2 sm:flex-row sm:items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  rename.mutate();
                }}
              >
                <Field className="sm:max-w-sm">
                  <FieldLabel htmlFor="org-name">Name</FieldLabel>
                  <Input id="org-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!owner} maxLength={40} />
                </Field>
                {owner && (
                  <Button type="submit" variant="outline" disabled={rename.isPending || !name.trim() || name === org.data?.name}>
                    {rename.isPending ? <Spinner /> : <Check />} Rename
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" /> Access
              </CardTitle>
              <CardDescription>Checked on every sign-in and every request, API tokens included.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="req-idp">
                    <KeyRound className="size-4 text-muted-foreground" /> Required sign-in method
                  </FieldLabel>
                  <Select value={provider} onValueChange={setProvider} disabled={!owner}>
                    <SelectTrigger id="req-idp" className="w-full sm:w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      <SelectItem value="any">
                        <KeyRound /> Any enabled method
                      </SelectItem>
                      {methods.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          <BrandIcon brand={p.brand} fallback={p.id === "email" ? Mail : KeyRound} /> {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>Members who signed in another way are asked to sign in again with this one before they can open the organization.</FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="ip-add">
                    <Network className="size-4 text-muted-foreground" /> IP allowlist
                  </FieldLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {ips.map((ip) => (
                      <Badge key={ip} variant="outline" className="gap-1 pr-1 font-mono">
                        <Globe /> {ip}
                        {owner && (
                          <Tip label="Remove">
                            <button type="button" className="rounded-sm text-muted-foreground hover:text-foreground" aria-label={`Remove ${ip}`} onClick={() => setIps((x) => x.filter((y) => y !== ip))}>
                              <X />
                            </button>
                          </Tip>
                        )}
                      </Badge>
                    ))}
                    {ips.length === 0 && <span className="text-xs text-muted-foreground">Any address</span>}
                  </div>
                  {owner && (
                    <InputGroup className="sm:max-w-sm">
                      <InputGroupInput
                        id="ip-add"
                        placeholder="10.0.0.0/8 or 2001:db8::/32"
                        className="font-mono"
                        value={ipDraft}
                        aria-invalid={draftBad}
                        onChange={(e) => setIpDraft(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && addIp()}
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton onClick={addIp} disabled={draftBad}>
                          <Plus /> Add
                        </InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                  )}
                  <FieldDescription>{draftBad ? "That isn't an IP address or CIDR range." : "Empty allows every address. corev won't save a list that leaves out the address you're using now."}</FieldDescription>
                </Field>

                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel htmlFor="team-scoped">
                      <FolderGit2 className="size-4 text-muted-foreground" /> Only team repos
                    </FieldLabel>
                    <FieldDescription>
                      Members outside a team (or in teams without repo patterns) see no repos. Off: they see every repo. Owners and Admins always see every repo.
                    </FieldDescription>
                  </FieldContent>
                  <Switch id="team-scoped" checked={scoped} onCheckedChange={setScoped} disabled={!owner} />
                </Field>
              </FieldGroup>
            </CardContent>
            {owner && (
              <CardFooter className="justify-end">
                <Button onClick={() => save.mutate()} disabled={save.isPending}>
                  {save.isPending ? <Spinner /> : <Check />} Save access settings
                </Button>
              </CardFooter>
            )}
          </Card>

          <Card size="sm" className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <DoorOpen className="size-4 text-muted-foreground" /> Who can join
              </CardTitle>
              <CardDescription>
                {settings.data?.allowed_domains.length ? `Email domains: ${settings.data?.allowed_domains.join(", ")}` : "Any email domain"} ·{" "}
                {settings.data?.auto_join_role ? `auto-join as ${roleLabel[settings.data?.auto_join_role]}` : "invite only"}
              </CardDescription>
            </CardHeader>
            <CardFooter>
              <Button variant="link" className="h-auto px-0" asChild>
                <Link to="/w/$ws/invites" params={{ ws }}>
                  Change on the Invites page <ArrowRight data-icon="inline-end" />
                </Link>
              </Button>
            </CardFooter>
          </Card>
        </div>
      )}
    </>
  );
}
