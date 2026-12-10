import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { newWorkspace, readWorkspace, type Workspace, writeWorkspace } from "../config";
import { EDITION } from "../edition";
import { HttpError } from "../exec";
import { paths } from "../paths";
import type { Vault } from "../vault";
import type { ControlStore } from "./control";
import { TenantStore } from "./tenant";

// Creating, importing and deleting tenants. Runs in the main process, which
// opens a tenant.db only here: to seed a new tenant or import corev 0.x data.

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "ws";
}

export function newTenantId(name: string, control: ControlStore): string {
  for (;;) {
    const id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`;
    if (!control.tenant(id)) return id;
  }
}

/** Creates a tenant: control row with its wrapped key, folder, and seeded settings. */
export function createTenant(control: ControlStore, vault: Vault, name: string, opts: { id?: string; hostCredentials?: boolean; seed?: (w: Workspace) => void } = {}): string {
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new HttpError(400, "name it first");
  const id = opts.id ?? newTenantId(clean, control);
  if (control.tenant(id)) throw new HttpError(409, `${id} already exists`);
  const { key, wrapped } = vault.newTenantKey(id);
  mkdirSync(paths.tenant(id), { recursive: true, mode: 0o700 });
  const store = new TenantStore(id, key);
  try {
    const w = newWorkspace(clean, id);
    opts.seed?.(w);
    writeWorkspace(store, w);
    store.audit({ actor: "system", action: "tenant.created", target: id });
  } finally {
    store.close();
    key.fill(0);
  }
  control.addTenant({ id, name: clean, wrapped_key: wrapped, host_credentials: EDITION === "personal" && !!opts.hostCredentials });
  return id;
}

export function deleteTenant(control: ControlStore, id: string) {
  if (!control.tenant(id)) throw new HttpError(404, `no workspace "${id}"`);
  control.removeTenant(id);
  rmSync(paths.tenant(id), { recursive: true, force: true });
}

/**
 * First start of corev 1.x on a corev 0.x folder: moves config.json and the
 * review JSON files into control.db and per-tenant tenant.db files, then keeps
 * the originals in backups/legacy-<time>/. Existing workspaces keep using this
 * computer's logins (as they did before); new ones start sandboxed.
 */
export function importLegacy(control: ControlStore, vault: Vault): { imported: string[]; backup: string } | null {
  if (control.tenants().length || !existsSync(paths.legacyConfig)) return null;
  let cfg: { workspaces?: (Partial<Workspace> & { id: string; name: string })[] };
  try {
    cfg = JSON.parse(readFileSync(paths.legacyConfig, "utf8"));
  } catch {
    return null;
  }
  const imported: string[] = [];
  for (const old of cfg.workspaces ?? []) {
    const id = /^[a-z0-9][a-z0-9-]{0,63}$/.test(old.id) ? old.id : newTenantId(old.name ?? "workspace", control);
    createTenant(control, vault, old.name || id, {
      id,
      hostCredentials: true,
      seed: (w) => {
        const d = newWorkspace(old.name || id, id);
        Object.assign(w, { ...d, ...old, id, llm: { ...d.llm, ...old.llm }, github: { ...d.github, ...old.github }, gitlab: { ...d.gitlab, ...old.gitlab } });
      },
    });
    const dir = join(paths.legacyReviews, old.id);
    if (existsSync(dir)) {
      const key = vault.tenantKey(id);
      const store = new TenantStore(id, key);
      try {
        for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
          try {
            const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
            store.saveReview({ ...j, ws: id, state: j.state === "done" || j.state === "error" ? j.state : "error", error: j.state === "done" || j.state === "error" ? j.error : "interrupted by an upgrade" });
          } catch {}
        }
        // The worker reads settings back the same way; check the round trip now.
        readWorkspace(store);
      } finally {
        store.close();
        key.fill(0);
      }
    }
    imported.push(id);
  }
  const backup = join(paths.backups, `legacy-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(backup, { recursive: true, mode: 0o700 });
  renameSync(paths.legacyConfig, join(backup, "config.json"));
  if (existsSync(paths.legacyReviews)) {
    cpSync(paths.legacyReviews, join(backup, "reviews"), { recursive: true });
    rmSync(paths.legacyReviews, { recursive: true, force: true });
  }
  control.audit({ actor: "system", action: "legacy.imported", detail: { tenants: imported, backup } });
  return { imported, backup };
}

/** A fresh install starts with one workspace (Personal edition). */
export function ensureDefaultTenant(control: ControlStore, vault: Vault) {
  if (control.tenants().length || vault.locked || EDITION !== "personal") return;
  createTenant(control, vault, "Personal", { id: "personal" });
}
