// System → Database: the SQLite files, their check, and a slot for PostgreSQL (T-03).
// Built from the mockup's system/database.tsx (Sqlite).
import type { PerTenant, TenantDbCheck } from "@shared/connections";
import { useMutation } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Database, DatabaseZap, Lock, Stethoscope } from "lucide-react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { Code, Kv } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/client";
import { fmtBytes } from "./format";
import { Section } from "./parts";
import { useDatabase } from "./queries";

interface CheckResult {
  ok: boolean;
  control: string[];
  tenants: PerTenant<TenantDbCheck>[];
}

export function DatabaseTab({ error }: { error: (e: Error) => React.ReactNode }) {
  const db = useDatabase();
  const meta = useMeta();
  const personal = meta?.edition !== "enterprise";
  const check = useMutation({
    mutationFn: () => api<CheckResult>("/api/instance/system/check", { method: "POST" }),
    onSuccess: (r) => {
      const failed = r.tenants.filter((t) => t.error || !t.result?.ok);
      if (r.ok) toast.success("All files OK", { description: `quick_check passed on control.db and ${r.tenants.length} ${meta?.tenant_word ?? "workspace"} database${r.tenants.length === 1 ? "" : "s"}` });
      else toast.error("Some files need attention", { description: [r.control.join() !== "ok" ? "control.db" : "", ...failed.map((t) => `${t.name}: ${t.error ?? t.result?.messages[0] ?? "failed"}`)].filter(Boolean).join(" · ") });
    },
    onError: (e) => toast.error("Couldn't check the files", { description: e.message }),
  });

  if (db.error) return error(db.error);
  const d = db.data;
  const results = new Map(check.data?.tenants.map((t) => [t.tenant, t]) ?? []);

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="SQLite"
        icon={<BrandIcon brand="sqlite" />}
        description={d ? `${d.version} · journal ${d.journal_mode} · one file per ${meta?.tenant_word ?? "workspace"} plus control.db` : "Loading…"}
        footer={
          <Button size="sm" disabled={check.isPending || !d} onClick={() => check.mutate()}>
            {check.isPending ? <Spinner data-icon="inline-start" /> : <Stethoscope data-icon="inline-start" />} Check files
          </Button>
        }
      >
        {!d ? (
          <div className="space-y-2">
            {[0, 1, 2].map((n) => (
              <Skeleton key={n} className="h-9" />
            ))}
          </div>
        ) : (
          <>
            <ul className="divide-y rounded-lg border">
              <FileRow path={d.control.path} bytes={d.control.bytes} label="Instance" status={check.data ? check.data.control.join() === "ok" : undefined} />
              {d.tenants.map((t) => {
                const r = results.get(t.id);
                return <FileRow key={t.id} path={t.path} bytes={t.bytes} label={t.name} status={r ? !r.error && !!r.result?.ok : undefined} detail={r?.error ?? (r?.result && !r.result.ok ? r.result.messages[0] : undefined)} />;
              })}
            </ul>
            <div className="mt-3 divide-y">
              <Kv k="Instance schema">
                version {d.control.schema}
                {d.control.migrated_at ? <span className="text-muted-foreground"> · migrated {new Date(d.control.migrated_at).toLocaleDateString()}</span> : null}
              </Kv>
              <Kv k="Migrations">
                <span className="text-muted-foreground">corev applies them at startup, and each {meta?.tenant_word ?? "workspace"}'s when its worker starts.</span>
              </Kv>
            </div>
          </>
        )}
      </Section>

      {personal ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" /> SQLite is all a single person needs. PostgreSQL is for teams running several web or worker processes.
        </p>
      ) : (
        <Section title="PostgreSQL" icon={<BrandIcon brand="postgresql" />} description="Needed for more than one web or worker process.">
          <Empty className="border border-dashed py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <DatabaseZap />
              </EmptyMedia>
              <EmptyTitle>Not set up</EmptyTitle>
              <EmptyDescription>
                corev uses SQLite here. PostgreSQL support, with <Code>corev db migrate</Code> to move the data, is on its way; its connection, pool and health will show here.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Section>
      )}
    </div>
  );
}

function FileRow({ path, bytes, label, status, detail }: { path: string; bytes: number; label: string; status?: boolean; detail?: string }) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="flex min-w-0 items-center gap-2">
        {status === undefined ? <Database className="size-4 shrink-0 text-muted-foreground" /> : status ? <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="OK" /> : <CircleAlert className="size-4 shrink-0 text-destructive" aria-label="Problem" />}
        <span className="min-w-0">
          <span className="block truncate text-sm">{label}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground" title={path}>
            {path}
          </span>
          {detail && <span className="block truncate text-xs text-destructive">{detail}</span>}
        </span>
      </span>
      <span className="shrink-0 text-sm tabular-nums">{fmtBytes(bytes)}</span>
    </li>
  );
}
