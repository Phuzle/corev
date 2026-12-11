// System → Database: backend, connection (password hidden), TLS, auth, pool, health, migrations,
// and moving from SQLite to PostgreSQL (plan §2).
import { cn } from "cn";
import { Archive, ChevronDown, CircleCheck, Database, DatabaseZap, FileKey, KeyRound, Lock, Pencil, PlugZap, ShieldCheck, Stethoscope, TableProperties, Terminal } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Edition } from "../data";
import { Code, Kv, LockBadge } from "../kit";
import { type DbAuth, type DbProvider, dbProviders, type DbState, dbState, type Deploy, migrateOutput, migrateSteps, sqliteFiles, tenantSchemas, tlsModes } from "./data";
import { BusyButton, CodeBlock, Section, Stepper } from "./parts";

const authLabel: Record<DbAuth, string> = {
  password: "Password in the URL",
  file: "Password file",
  iam: "RDS IAM",
};

const checks = (db: DbState) => [
  { label: "Connection", value: `${db.host?.split(":")[0].split(".")[0]} · ${db.latency}` },
  { label: "TLS", value: db.tls === "disable" ? "off (same network)" : `${db.tls} · certificate valid until Aug 2027` },
  { label: "Server version", value: `${db.version} · 14 or newer needed` },
  { label: "Migrations", value: `${db.migrations.applied} of ${db.migrations.total} applied` },
  { label: "Tenant schemas", value: `${tenantSchemas.length - 1} of ${tenantSchemas.length - 1}, each with its own role` },
];

export function DatabaseTab({ deploy, edition }: { deploy: Deploy; edition: Edition }) {
  const db = dbState(deploy, edition);
  return db.backend === "postgres" ? <Postgres db={db} deploy={deploy} /> : <Sqlite db={db} edition={edition} />;
}

function ProviderMark({ id, className }: { id: DbProvider; className?: string }) {
  const p = dbProviders.find((x) => x.id === id);
  return p ? <BrandIcon brand={p.brand} className={className} /> : null;
}

function Postgres({ db, deploy }: { db: DbState; deploy: Deploy }) {
  const [edit, setEdit] = useState(false);
  const [checked, setChecked] = useState(false);
  const provider = dbProviders.find((p) => p.id === db.provider);
  const readOnly = deploy === "kubernetes-ro";
  const masked = `postgres://${db.user}@${db.host}/${db.database}?sslmode=${db.tls}${db.caBundle ? `&sslrootcert=${db.caBundle}` : ""}`;

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Connection"
        icon={<Database />}
        description={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <BrandIcon brand="postgresql" className="size-3.5" /> PostgreSQL on {provider && <ProviderMark id={provider.id} className="size-3.5" />} {provider?.label}
          </span>
        }
        action={<LockBadge layer="the environment" by="COREV_DATABASE_URL" />}
        footer={
          <>
            <BusyButton
              size="sm"
              icon={<PlugZap data-icon="inline-start" />}
              ms={1300}
              onDone={() => {
                setChecked(true);
                toast.success("Connection OK", { description: `${db.version} · ${db.latency} · TLS ${db.tls}` });
              }}
            >
              Check connection
            </BusyButton>
            <Button size="sm" variant="outline" onClick={() => setEdit(true)}>
              <Pencil data-icon="inline-start" /> Change connection
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="divide-y">
            <Kv k="Host">
              <span className="block max-w-full truncate font-mono text-xs">{db.host}</span>
            </Kv>
            <Kv k="Database · user">
              <span className="font-mono text-xs">
                {db.database} · {db.user}
              </span>
            </Kv>
            <Kv k="Auth">
              <span className="flex items-center gap-1.5">
                {db.auth === "iam" ? <BrandIcon brand="aws" className="size-3.5" /> : db.auth === "file" ? <FileKey className="size-3.5 text-muted-foreground" /> : <KeyRound className="size-3.5 text-muted-foreground" />}
                {db.auth && authLabel[db.auth]}
              </span>
            </Kv>
            <Kv k="Password">
              <span className="text-muted-foreground">
                {db.auth === "iam" ? "None: IAM token" : db.auth === "file" ? <Code>/run/secrets/corev-db-password</Code> : "Hidden"}
              </span>
            </Kv>
            <Kv k="TLS">
              <span className="flex flex-wrap items-center gap-1.5">
                <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                <Code>{db.tls}</Code>
                {db.caBundle && <span className="truncate font-mono text-xs text-muted-foreground">{db.caBundle}</span>}
              </span>
            </Kv>
            {db.pool && (
              <Kv k="Pool">
                <span className="flex items-center gap-2">
                  <Progress value={(db.pool.used / db.pool.size) * 100} className="h-1.5 w-20" aria-label="Pool use" />
                  <span className="tabular-nums">
                    {db.pool.used} of {db.pool.size} in use
                  </span>
                </span>
              </Kv>
            )}
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">Read at startup from the URL below, with the password removed.</p>
            <CodeBlock code={masked} label="connection URL" />
          </div>
          {checked && (
            <ul className="space-y-1.5 rounded-lg border p-3 text-sm">
              {checks(db).map((c) => (
                <li key={c.label} className="flex flex-wrap items-center gap-x-2">
                  <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{c.label}</span>
                  <span className="text-muted-foreground">{c.value}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Health" icon={<Stethoscope />} description={<>Same checks as <Code>corev db check</Code>.</>}>
          <div className="divide-y">
            <Kv k="Version">{db.version}</Kv>
            <Kv k="Latency">{db.latency} p50 · 4.2 ms p95</Kv>
            <Kv k="Migrations">
              <span className="flex items-center gap-1.5">
                <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" /> {db.migrations.applied} of {db.migrations.total}
              </span>
            </Kv>
            <Kv k="Last migration">
              <span className="font-mono text-xs">{db.migrations.last}</span>
            </Kv>
            <Kv k="Backups">{provider?.id === "rds" ? "RDS snapshots, daily" : "pg_dump, run by you"}</Kv>
          </div>
        </Section>

        <Section title="Schemas" icon={<TableProperties />} description="One schema per tenant, each with its own role where the server allows it.">
          <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Schema</TableHead>
                  <TableHead className="hidden sm:table-cell">Role</TableHead>
                  <TableHead className="pr-4 text-right">Size</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tenantSchemas.map((s) => (
                  <TableRow key={s.schema}>
                    <TableCell className="pl-4">
                      <span className="font-mono text-xs">{s.schema}</span> <span className="text-xs text-muted-foreground">{s.owner}</span>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs sm:table-cell">{s.role}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{s.size}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Section>
      </div>

      <Collapsible>
        <Section title="Moving another instance from SQLite" icon={<DatabaseZap />} action={<MoreToggle />}>
          <CollapsibleContent>
            <MigrateSteps />
          </CollapsibleContent>
        </Section>
      </Collapsible>

      <ChangeConnectionDialog open={edit} onOpenChange={setEdit} db={db} deploy={deploy} readOnly={readOnly} />
    </div>
  );
}

function MoreToggle() {
  return (
    <CollapsibleTrigger asChild>
      <Button variant="ghost" size="sm" className="group">
        <ChevronDown data-icon="inline-start" className="transition-transform group-data-[state=open]:rotate-180" /> Steps
      </Button>
    </CollapsibleTrigger>
  );
}

function MigrateSteps() {
  return (
    <div className="space-y-4">
      <ol className="space-y-4">
        {migrateSteps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums">{i + 1}</span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-sm font-medium">{s.title}</p>
              {s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
              <CodeBlock code={s.cmd} label={`step ${i + 1} command`} />
            </div>
          </li>
        ))}
      </ol>
      <div className="space-y-1.5">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Terminal className="size-3.5" /> What step 3 prints
        </p>
        <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">{migrateOutput}</pre>
      </div>
    </div>
  );
}

function Sqlite({ db, edition }: { db: DbState; edition: Edition }) {
  const files = sqliteFiles(edition);
  const personal = edition === "personal";
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="SQLite"
        icon={<BrandIcon brand="sqlite" />}
        description={`${db.version} · WAL on · one file per ${personal ? "workspace" : "organization"} plus control.db`}
        footer={
          <>
            <BusyButton size="sm" icon={<Stethoscope data-icon="inline-start" />} ms={1200} onDone={() => toast.success("All files OK", { description: `quick_check passed on ${files.length} files · ${db.migrations.applied} of ${db.migrations.total} migrations` })}>
              Check files
            </BusyButton>
            <BusyButton size="sm" variant="outline" icon={<Archive data-icon="inline-start" />} ms={1600} onDone={() => toast.success("Backup written", { description: `${personal ? "~/.config/corev" : "/var/lib/corev"}/backups/2026-12-11.tar.zst · 231 MB` })}>
              Back up now
            </BusyButton>
          </>
        }
      >
        <div className="divide-y rounded-lg border">
          {files.map((f) => (
            <div key={f.path} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="flex min-w-0 items-center gap-2">
                <Database className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono text-xs">{f.path}</span>
              </span>
              <span className="shrink-0 text-sm tabular-nums">{f.size}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          <Code>corev backup</Code> writes a consistent copy while corev runs. Migrations: {db.migrations.applied} of {db.migrations.total}, last <span className="font-mono">{db.migrations.last}</span>.
        </p>
      </Section>

      {personal ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" /> SQLite is all a single person needs. PostgreSQL is for teams running several web or worker processes.
        </p>
      ) : (
        <Section title="Move to PostgreSQL" icon={<DatabaseZap />} description="Needed for more than one web or worker process. Any PostgreSQL 14 or newer works:">
          <div className="space-y-5">
            <ul className="flex flex-wrap gap-2">
              {dbProviders.map((p) => (
                <li key={p.id}>
                  <Badge variant="outline" className="h-7 gap-1.5 px-2.5">
                    <BrandIcon brand={p.brand} className="size-3.5" /> {p.label}
                  </Badge>
                </li>
              ))}
            </ul>
            <MigrateSteps />
          </div>
        </Section>
      )}
    </div>
  );
}

function ChangeConnectionDialog({ open, onOpenChange, db, deploy, readOnly }: { open: boolean; onOpenChange: (o: boolean) => void; db: DbState; deploy: Deploy; readOnly: boolean }) {
  const [provider, setProvider] = useState<DbProvider>(db.provider ?? "postgres");
  const [auth, setAuth] = useState<DbAuth>(db.auth ?? "password");
  const [tls, setTls] = useState(db.tls ?? "verify-full");
  const [pool, setPool] = useState(db.pool?.size ?? 10);
  const [ok, setOk] = useState(false);
  const p = dbProviders.find((x) => x.id === provider) ?? dbProviders[0];
  const iamAllowed = provider === "rds";
  const effectiveAuth: DbAuth = auth === "iam" && !iamAllowed ? "password" : auth;
  const host = provider === db.provider ? (db.host?.split(":")[0] ?? p.host) : p.host;
  const k8s = deploy === "kubernetes" || deploy === "kubernetes-ro";
  const ca = provider === "rds" ? "/etc/corev/rds-global-bundle.pem" : "/etc/corev/ca.pem";
  const url = `postgres://corev_app@${host}:5432/corev?sslmode=${tls}`;
  const values = k8s
    ? `database:
  url: ${url}
  auth: ${effectiveAuth === "iam" ? "rds-iam" : effectiveAuth === "file" ? "password-file" : "password"}${effectiveAuth === "file" ? "\n  passwordSecret: corev-db       # key: password" : ""}${tls.startsWith("verify") ? `\n  caBundle: ${ca}` : ""}
  pool: ${pool}`
    : `COREV_DATABASE_URL=${url}${effectiveAuth === "file" ? "\nCOREV_DATABASE_PASSWORD_FILE=/run/secrets/corev-db-password" : ""}${tls.startsWith("verify") ? `\nCOREV_DATABASE_CA=${ca}` : ""}
COREV_DATABASE_POOL=${pool}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BrandIcon brand="postgresql" /> Change the database connection
          </DialogTitle>
          <DialogDescription>corev reads the connection at startup. Check the new one here, then put the values in {k8s ? "the Helm values and roll the Deployments" : "the environment and restart"}.</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 min-h-0 flex-1 space-y-6 overflow-y-auto px-4">
          <FieldGroup>
            <Field>
              <FieldLabel>Where PostgreSQL runs</FieldLabel>
              <RadioGroup value={provider} onValueChange={(v) => { setProvider(v as DbProvider); setOk(false); }} className="grid gap-2 sm:grid-cols-2">
                {dbProviders.map((x) => (
                  <FieldLabel key={x.id} htmlFor={`prov-${x.id}`}>
                    <Field orientation="horizontal">
                      <BrandIcon brand={x.brand} className="mt-0.5" />
                      <FieldContent>
                        <FieldTitle>{x.label}</FieldTitle>
                      </FieldContent>
                      <RadioGroupItem value={x.id} id={`prov-${x.id}`} />
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
              <FieldDescription>{p.note}</FieldDescription>
            </Field>

            <div className="grid gap-4 sm:grid-cols-[1fr_6rem]">
              <Field>
                <FieldLabel htmlFor="db-host">Host</FieldLabel>
                <Input id="db-host" key={provider} className="font-mono text-xs" defaultValue={host} />
              </Field>
              <Field>
                <FieldLabel htmlFor="db-port">Port</FieldLabel>
                <Input id="db-port" inputMode="numeric" defaultValue={5432} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="db-name">Database</FieldLabel>
                <Input id="db-name" className="font-mono text-xs" defaultValue="corev" />
              </Field>
              <Field>
                <FieldLabel htmlFor="db-user">User</FieldLabel>
                <Input id="db-user" className="font-mono text-xs" defaultValue="corev_app" />
              </Field>
            </div>

            <Field>
              <FieldLabel>Auth</FieldLabel>
              <RadioGroup value={effectiveAuth} onValueChange={(v) => setAuth(v as DbAuth)} className="grid gap-2 sm:grid-cols-3">
                {(["password", "file", "iam"] as DbAuth[]).map((a) => (
                  <FieldLabel key={a} htmlFor={`auth-${a}`} className={cn(a === "iam" && !iamAllowed && "opacity-50")}>
                    <Field orientation="horizontal">
                      {a === "iam" ? <BrandIcon brand="aws" className="mt-0.5" /> : a === "file" ? <FileKey className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                      <FieldContent>
                        <FieldTitle>{a === "password" ? "Password" : authLabel[a]}</FieldTitle>
                      </FieldContent>
                      <RadioGroupItem value={a} id={`auth-${a}`} disabled={a === "iam" && !iamAllowed} />
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
              {effectiveAuth === "password" && (
                <Input type="password" autoComplete="off" placeholder="Paste the password" aria-label="Database password" className="mt-2" />
              )}
              {effectiveAuth === "file" && <Input aria-label="Password file" className="mt-2 font-mono text-xs" defaultValue={k8s ? "secret corev-db, key password" : "/run/secrets/corev-db-password"} />}
              <FieldDescription>
                {effectiveAuth === "iam"
                  ? "No password. corev asks AWS for a 15-minute token with the pod's role (rds-db:connect) and refreshes it."
                  : effectiveAuth === "file"
                    ? "A Docker or Kubernetes secret. corev reads it again when it changes."
                    : "Stored encrypted. You can replace it later, but never view it."}
                {!iamAllowed && " RDS IAM is only for AWS RDS and Aurora."}
              </FieldDescription>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="db-tls">TLS mode</FieldLabel>
                <Select value={tls} onValueChange={setTls}>
                  <SelectTrigger id="db-tls" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {tlsModes.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.id === "disable" ? <Lock className="opacity-40" /> : <ShieldCheck />} {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>{tlsModes.find((m) => m.id === tls)?.hint}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="db-ca">CA bundle</FieldLabel>
                <Input id="db-ca" key={provider} className="font-mono text-xs" disabled={!tls.startsWith("verify")} defaultValue={ca} />
                <FieldDescription>{provider === "rds" ? "The chart can mount the RDS global bundle." : "Leave empty to use the system's trusted roots."}</FieldDescription>
              </Field>
            </div>

            <Field orientation="horizontal" className="items-center justify-between">
              <FieldContent>
                <FieldLabel htmlFor="db-pool">Pool size</FieldLabel>
                <FieldDescription>Connections per process. Behind PgBouncer (transaction mode) or RDS Proxy, keep it small.</FieldDescription>
              </FieldContent>
              <Stepper id="db-pool" label="pool size" value={pool} min={2} max={100} onChange={setPool} />
            </Field>
          </FieldGroup>

          {ok && (
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-sm">
                <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> Connected · PostgreSQL 16.4 · 2.1 ms · TLS {tls} · 0 of 42 migrations applied
              </p>
              <p className="text-xs text-muted-foreground">{k8s ? "Helm values" : "Environment"}, without the password:</p>
              <CodeBlock code={values} label="values" />
              {k8s && readOnly && <p className="text-xs text-muted-foreground">corev can't roll the Deployments in read-only mode. Run helm upgrade with these values.</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <BusyButton
            ms={1400}
            icon={<PlugZap data-icon="inline-start" />}
            onDone={() => {
              setOk(true);
              toast.success("Connection OK", { description: "The new database is empty. Run corev db migrate to copy data into it." });
            }}
          >
            Check connection
          </BusyButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
