import type { HostAccountInput, HostAccountView, HostKindInfo } from "@shared/hosts";
import { Save } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { HostTile } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { api, useWsMutation, wsPath } from "@/lib/client";

// Add or edit one account on Gitea / Forgejo, Bitbucket or Azure DevOps. The token
// or password is write-only: an edit keeps the saved one unless a new one is pasted.

interface Form {
  host: string;
  label: string;
  api_base: string;
  auth: "token" | "basic";
  username: string;
  secret: string;
}

const initial = (kind: HostKindInfo, a?: HostAccountView): Form => ({
  host: a?.host ?? kind.hosts[0]?.host ?? "",
  label: a?.label ?? "",
  api_base: a?.api_base ?? "",
  auth: a?.auth ?? "token",
  username: a?.username ?? "",
  secret: "",
});

/** Toasts what the save-time test found, so the person knows right away whether it works. */
function toastCheck(a: HostAccountView, verb: string) {
  const name = a.label || a.host;
  if (a.checked?.ok) toast.success(`${verb} ${name}`, { description: a.checked.login ? `Acts as ${a.checked.login}` : undefined });
  else if (a.checked) toast.warning(`${verb} ${name}, but the test failed`, { description: a.checked.error ?? undefined });
  else toast.success(`${verb} ${name}`);
}

export function HostAccountDialog({ ws, kind, account, open, onOpenChange }: { ws: string; kind: HostKindInfo; account?: HostAccountView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [form, setForm] = useState<Form>(() => initial(kind, account));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const id = useId();
  const editing = !!account;
  // A new user name or a switch of method needs the secret again (the server says so too).
  const needsSecret = !editing || form.auth !== account.auth || (form.auth === "basic" && form.username.trim() !== (account.username ?? ""));

  const save = useWsMutation(
    ws,
    (body: Partial<HostAccountInput>) => api<HostAccountView>(wsPath(ws, editing ? `/hosts/${encodeURIComponent(account.id)}` : "/hosts"), { method: editing ? "PATCH" : "POST", body }),
    {
      invalidate: [["hosts"], ["lists"]],
      onSuccess: (a) => {
        toastCheck(a, editing ? "Saved" : "Added");
        onOpenChange(false);
      },
    },
  );

  const submit = () => {
    const body: Partial<HostAccountInput> = {
      kind: kind.kind,
      host: form.host.trim(),
      label: form.label.trim(),
      api_base: form.api_base.trim() || null,
      auth: form.auth,
      ...(form.auth === "basic" ? { username: form.username.trim() } : {}),
      ...(form.secret.trim() ? { secret: form.secret.trim() } : {}),
    };
    save.mutate(body);
  };

  const ready = !!form.host.trim() && (!needsSecret || !!form.secret.trim()) && (form.auth === "token" || !!form.username.trim());
  const known = kind.hosts.map((h) => `${h.label}: ${h.host}`).join(". ");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) submit();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex min-w-0 items-center gap-2">
              <HostTile host={kind.kind} size="sm" /> <span className="truncate">{editing ? `Edit ${account.label || account.host}` : `Add a ${kind.name} account`}</span>
            </DialogTitle>
            <DialogDescription>{editing ? "Leave the token empty to keep the saved one." : "corev saves the account, then tests it and shows who it acts as."}</DialogDescription>
          </DialogHeader>
          <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={`${id}-host`}>Host</FieldLabel>
                <Input id={`${id}-host`} className="font-mono text-xs" value={form.host} onChange={(e) => set("host", e.target.value)} placeholder={kind.hosts[0]?.host} autoComplete="off" spellCheck={false} required />
                <FieldDescription>
                  {known}. Self-hosted: your server's host, with :port or a sub-path if it has one.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-label`}>
                  Name <span className="font-normal text-muted-foreground">(optional)</span>
                </FieldLabel>
                <Input id={`${id}-label`} value={form.label} onChange={(e) => set("label", e.target.value)} placeholder={kind.hosts[0]?.label} maxLength={80} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-api`}>
                  {kind.api_base_label} <span className="font-normal text-muted-foreground">(optional)</span>
                </FieldLabel>
                <Input id={`${id}-api`} className="font-mono text-xs" value={form.api_base} onChange={(e) => set("api_base", e.target.value)} placeholder={kind.api_base_placeholder} autoComplete="off" spellCheck={false} />
                <FieldDescription>{kind.api_base_help}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel id={`${id}-auth`}>Sign in with</FieldLabel>
                <RadioGroup value={form.auth} onValueChange={(v) => set("auth", v as Form["auth"])} className="flex flex-wrap gap-x-5 gap-y-2" aria-labelledby={`${id}-auth`}>
                  <Field orientation="horizontal" className="w-auto">
                    <RadioGroupItem value="token" id={`${id}-auth-token`} />
                    <FieldLabel htmlFor={`${id}-auth-token`} className="font-normal">
                      {kind.token_label}
                    </FieldLabel>
                  </Field>
                  <Field orientation="horizontal" className="w-auto">
                    <RadioGroupItem value="basic" id={`${id}-auth-basic`} />
                    <FieldLabel htmlFor={`${id}-auth-basic`} className="font-normal">
                      User name and password
                    </FieldLabel>
                  </Field>
                </RadioGroup>
              </Field>
              {form.auth === "basic" && (
                <Field>
                  <FieldLabel htmlFor={`${id}-user`}>{kind.basic_user_label}</FieldLabel>
                  <Input id={`${id}-user`} value={form.username} onChange={(e) => set("username", e.target.value)} autoComplete="off" spellCheck={false} required />
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor={`${id}-secret`}>
                  {form.auth === "token" ? kind.token_label : kind.basic_secret_label} {editing && account.has_secret && !needsSecret && <Badge variant="secondary">saved</Badge>}
                </FieldLabel>
                <Input
                  id={`${id}-secret`}
                  type="password"
                  autoComplete="off"
                  value={form.secret}
                  onChange={(e) => set("secret", e.target.value)}
                  placeholder={editing && !needsSecret ? "Saved. Paste a new one to replace it" : ""}
                  required={needsSecret}
                />
                <FieldDescription>{form.auth === "token" ? kind.token_help : kind.basic_help} Stored encrypted; never shown again.</FieldDescription>
              </Field>
            </FieldGroup>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} {editing ? "Save" : "Add and test"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
