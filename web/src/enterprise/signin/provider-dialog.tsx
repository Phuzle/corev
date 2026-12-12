import { OIDC_PRESETS, type OidcPreset, type ProviderKind, type ProviderView, type ProviderWrite, type SignInSettingsView } from "@shared/signin";
import { Check, Copy, ExternalLink, Info, KeyRound, Link2, Mail, RectangleEllipsis, TriangleAlert, Zap } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { brandOf, call, type Target } from "./api";

// Configure one sign-in provider. Used by Settings → Instance → Sign-in providers and by the
// first-run setup. Client secrets are write-only: empty keeps the stored one.

export interface Draft {
  id: string;
  kind: ProviderKind;
  preset?: OidcPreset;
}

const KIND_LABEL: Record<ProviderKind, string> = {
  github: "OAuth app",
  gitlab: "OAuth application",
  slack: "Sign in with Slack (OpenID Connect)",
  oidc: "OpenID Connect with PKCE",
  email: "Link or 6-digit code over the instance's email",
};

const DOCS: Partial<Record<ProviderKind, string>> = {
  github: "https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app",
  gitlab: "https://docs.gitlab.com/integration/oauth_provider/",
  slack: "https://api.slack.com/authentication/sign-in-with-slack",
};

export const providerTitle = (p: { kind: ProviderKind; name?: string; preset?: OidcPreset }) =>
  p.name || (p.kind === "oidc" ? (OIDC_PRESETS.find((x) => x.id === p.preset)?.name ?? "OIDC") : { github: "GitHub", gitlab: "GitLab", slack: "Slack", email: "Email", oidc: "OIDC" }[p.kind]);

export function ProviderMark({ p, className }: { p: { kind: string; preset?: string }; className?: string }) {
  return <BrandIcon brand={brandOf(p) as BrandId | undefined} fallback={p.kind === "email" ? Mail : KeyRound} className={className} />;
}

export function ProviderTile({ p }: { p: { kind: string; preset?: string } }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <ProviderMark p={p} className="size-5" />
    </span>
  );
}

function copy(text: string, what: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${what} copied`),
    () => toast.error("Couldn't copy"),
  );
}

function CallbackUrl({ url }: { url: string }) {
  return (
    <Field>
      <FieldLabel htmlFor="cb-url">Callback URL</FieldLabel>
      <InputGroup>
        <InputGroupInput id="cb-url" readOnly value={url} className="font-mono text-xs" />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Copy callback URL" onClick={() => copy(url, "Callback URL")}>
            <Copy />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <FieldDescription>Register this exact URL with the provider. It follows the public URL in the session settings.</FieldDescription>
    </Field>
  );
}

/** A unique id for a new OIDC provider from its preset ("okta", "okta-2"). */
export function newOidcId(preset: OidcPreset, taken: string[]) {
  const base = preset === "custom" ? "oidc" : preset;
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

export function ProviderDialogBody({ target, view, draft, onDone }: { target: Target; view: SignInSettingsView; draft: Draft; onDone: (v: SignInSettingsView) => void }) {
  const existing = view.providers.find((p) => p.id === draft.id) as (ProviderView & Record<string, any>) | undefined;
  const preset = OIDC_PRESETS.find((x) => x.id === (existing?.preset ?? draft.preset)) ?? OIDC_PRESETS[OIDC_PRESETS.length - 1]!;
  const [f, setF] = useState<Record<string, any>>(() => ({
    name: existing?.name ?? (draft.kind === "oidc" ? preset.name : ""),
    enabled: existing ? existing.enabled : true,
    client_id: existing?.client_id ?? "",
    client_secret: "",
    base_url: existing?.base_url ?? (draft.kind === "gitlab" ? "https://gitlab.com" : ""),
    allowed_orgs: (existing?.allowed_orgs ?? []).join(", "),
    team_id: existing?.team_id ?? "",
    issuer: existing?.issuer ?? preset.issuer,
    scopes: existing?.scopes ?? preset.scopes,
    trust_email: existing?.trust_email ?? !!preset.trust_email,
    groups_claim: existing?.groups_claim ?? "",
    mode: existing?.mode ?? "both",
    expires_min: String(existing?.expires_min ?? 15),
  }));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const set = (patch: Record<string, unknown>) => (setF((x) => ({ ...x, ...patch })), setError(""));
  const callbackUrl = `${view.public_url || view.origin}/api/auth/${draft.id}/callback`;
  const title = providerTitle({ kind: draft.kind, name: draft.kind === "oidc" ? f.name : undefined, preset: preset.id });

  const write = (): ProviderWrite => {
    const w: Record<string, unknown> = { kind: draft.kind, enabled: f.enabled };
    if (draft.kind !== "email") {
      w.client_id = f.client_id.trim();
      if (f.client_secret) w.client_secret = f.client_secret;
    }
    if (draft.kind === "github") Object.assign(w, { base_url: f.base_url.trim(), allowed_orgs: f.allowed_orgs.split(",").map((s: string) => s.trim()).filter(Boolean) });
    if (draft.kind === "gitlab") w.base_url = f.base_url.trim();
    if (draft.kind === "slack") w.team_id = f.team_id.trim();
    if (draft.kind === "oidc") Object.assign(w, { name: f.name.trim(), preset: preset.id, issuer: f.issuer.trim(), scopes: f.scopes, trust_email: f.trust_email, groups_claim: f.groups_claim.trim() });
    if (draft.kind === "email") Object.assign(w, { mode: f.mode, expires_min: Number(f.expires_min) });
    return w as ProviderWrite;
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const v = await call<SignInSettingsView>(target, `/signin/providers/${encodeURIComponent(draft.id)}`, { method: "PUT", body: write() });
      toast.success(`${title} saved`, { description: f.enabled ? "New sign-ins use it straight away." : "It's off until you turn it on." });
      onDone(v);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const r = await call<{ ok: boolean; detail?: string; error?: string }>(target, `/signin/providers/${encodeURIComponent(draft.id)}/test`, { body: {} });
      if (r.ok) toast.success("The issuer answers", { description: r.detail });
      else toast.error("Couldn't read the issuer", { description: r.error });
    } catch (err) {
      toast.error("Couldn't check the issuer", { description: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const secret = (label: string) => (
    <Field>
      <FieldLabel htmlFor="pv-secret">{label}</FieldLabel>
      <Input
        id="pv-secret"
        type="password"
        autoComplete="new-password"
        placeholder={existing?.has_secret ? "Stored · leave empty to keep" : "Paste it here"}
        value={f.client_secret}
        onChange={(e) => set({ client_secret: e.target.value })}
      />
      <FieldDescription>Stored encrypted with the master key; corev never shows it again.</FieldDescription>
    </Field>
  );

  return (
    <form onSubmit={save} className="flex flex-col gap-6">
      <DialogHeader>
        <div className="flex items-center gap-3">
          <ProviderTile p={{ kind: draft.kind, preset: preset.id }} />
          <div className="min-w-0 text-left">
            <DialogTitle className="truncate">{title}</DialogTitle>
            <DialogDescription>{KIND_LABEL[draft.kind]}</DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <FieldGroup className="gap-4">
        {draft.kind === "oidc" && (
          <>
            {preset.note && (
              <Alert>
                <Info />
                <AlertDescription>{preset.note}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor="pv-name">Button name</FieldLabel>
              <Input id="pv-name" required maxLength={40} value={f.name} onChange={(e) => set({ name: e.target.value })} />
              <FieldDescription>People see "Continue with {f.name || "…"}".</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="pv-issuer">Issuer URL</FieldLabel>
              <Input id="pv-issuer" required spellCheck={false} className="font-mono text-xs" value={f.issuer} onChange={(e) => set({ issuer: e.target.value })} />
              <FieldDescription>corev reads the rest from /.well-known/openid-configuration.</FieldDescription>
            </Field>
          </>
        )}
        {draft.kind === "github" && (
          <Field>
            <FieldLabel htmlFor="pv-base">GitHub Enterprise Server URL</FieldLabel>
            <Input id="pv-base" spellCheck={false} placeholder="Empty for github.com" className="font-mono text-xs" value={f.base_url} onChange={(e) => set({ base_url: e.target.value })} />
          </Field>
        )}
        {draft.kind === "gitlab" && (
          <Field>
            <FieldLabel htmlFor="pv-base">GitLab URL</FieldLabel>
            <Input id="pv-base" required spellCheck={false} className="font-mono text-xs" value={f.base_url} onChange={(e) => set({ base_url: e.target.value })} />
            <FieldDescription>gitlab.com or your self-managed GitLab.</FieldDescription>
          </Field>
        )}

        {draft.kind !== "email" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="pv-client">{draft.kind === "gitlab" ? "Application ID" : "Client ID"}</FieldLabel>
              <Input id="pv-client" required spellCheck={false} autoComplete="off" className="font-mono text-xs" value={f.client_id} onChange={(e) => set({ client_id: e.target.value })} />
            </Field>
            {secret(draft.kind === "gitlab" ? "Secret" : "Client secret")}
          </div>
        )}

        {draft.kind !== "email" && <CallbackUrl url={callbackUrl} />}
        {DOCS[draft.kind] && (
          <a href={DOCS[draft.kind]} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 self-start text-xs text-muted-foreground underline underline-offset-4">
            How to create it <ExternalLink className="size-3" aria-hidden />
          </a>
        )}

        {draft.kind === "oidc" && (
          <>
            <FieldSeparator />
            <Field>
              <FieldLabel htmlFor="pv-scopes">Scopes</FieldLabel>
              <Input id="pv-scopes" spellCheck={false} className="font-mono text-xs" value={f.scopes} onChange={(e) => set({ scopes: e.target.value })} />
              <FieldDescription>PKCE and a nonce are always on.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="pv-groups">Groups claim</FieldLabel>
              <Input id="pv-groups" spellCheck={false} placeholder="groups" className="font-mono text-xs sm:w-48" value={f.groups_claim} onChange={(e) => set({ groups_claim: e.target.value })} />
              <FieldDescription>Optional. The claim that lists the person's groups, for team sync.</FieldDescription>
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="pv-trust">Trust the email claim without email_verified</FieldLabel>
                <FieldDescription>Only for directories that control every address, like Microsoft Entra ID. Otherwise corev accepts verified emails only.</FieldDescription>
              </FieldContent>
              <Switch id="pv-trust" checked={f.trust_email} onCheckedChange={(v) => set({ trust_email: v })} />
            </Field>
          </>
        )}
        {draft.kind === "github" && (
          <Field>
            <FieldLabel htmlFor="pv-orgs">Only members of these GitHub orgs</FieldLabel>
            <Input id="pv-orgs" spellCheck={false} placeholder="acme, acme-labs" className="font-mono text-xs" value={f.allowed_orgs} onChange={(e) => set({ allowed_orgs: e.target.value })} />
            <FieldDescription>Empty lets any GitHub account through to the org policies. With orgs, corev asks for read:org.</FieldDescription>
          </Field>
        )}
        {draft.kind === "slack" && (
          <Field>
            <FieldLabel htmlFor="pv-team">Only this Slack workspace</FieldLabel>
            <Input id="pv-team" spellCheck={false} placeholder="T0123ABCD" className="font-mono text-xs sm:w-48" value={f.team_id} onChange={(e) => set({ team_id: e.target.value })} />
            <FieldDescription>The team ID, checked in the ID token. Empty allows any workspace.</FieldDescription>
          </Field>
        )}

        {draft.kind === "email" && (
          <>
            {!view.email_ready && (
              <Alert variant="destructive">
                <TriangleAlert />
                <AlertDescription>Set up the instance's email first: codes and links are sent with it.</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel>What people get</FieldLabel>
              <RadioGroup value={f.mode} onValueChange={(v) => set({ mode: v })} className="grid gap-2 sm:grid-cols-3">
                {[
                  { v: "link", t: "Link", d: "One click from the email", icon: Link2 },
                  { v: "code", t: "6-digit code", d: "Typed on any device", icon: RectangleEllipsis },
                  { v: "both", t: "Both", d: "Link, or the code", icon: Mail },
                ].map((o) => (
                  <FieldLabel key={o.v} htmlFor={`em-${o.v}`}>
                    <Field orientation="horizontal">
                      <FieldContent>
                        <FieldTitle>
                          <o.icon className="size-4 text-muted-foreground" aria-hidden /> {o.t}
                        </FieldTitle>
                        <FieldDescription>{o.d}</FieldDescription>
                      </FieldContent>
                      <RadioGroupItem value={o.v} id={`em-${o.v}`} />
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor="em-exp">Expires after</FieldLabel>
              <Select value={f.expires_min} onValueChange={(v) => set({ expires_min: v })}>
                <SelectTrigger id="em-exp" className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {["10", "15", "30", "60"].map((m) => (
                    <SelectItem key={m} value={m}>
                      {m === "60" ? "1 hour" : `${m} minutes`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>Each link or code works once. Requests are rate-limited per address and IP.</FieldDescription>
            </Field>
          </>
        )}

        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="pv-on">On</FieldLabel>
            <FieldDescription>Shown on the sign-in screen.</FieldDescription>
          </FieldContent>
          <Switch id="pv-on" checked={f.enabled} onCheckedChange={(v) => set({ enabled: v })} />
        </Field>
        {error && <FieldError>{error}</FieldError>}
      </FieldGroup>

      <DialogFooter className="gap-2">
        {(draft.kind === "oidc" || draft.kind === "slack") && existing && (
          <Button type="button" variant="outline" className="sm:mr-auto" disabled={testing} onClick={test}>
            {testing ? <Spinner /> : <Zap />} Check issuer
          </Button>
        )}
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={saving}>
          {saving ? <Spinner /> : <Check />} Save
        </Button>
      </DialogFooter>
    </form>
  );
}
