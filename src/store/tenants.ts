import { mkdirSync, rmSync } from "node:fs";
import { newWorkspace, type Workspace, writeWorkspace } from "../config";
import { EDITION } from "../edition";
import { HttpError } from "../exec";
import { paths } from "../paths";
import type { Vault } from "../vault";
import type { ControlStore } from "./control";
import { dropTenantDb } from "./open";
import { dropTenantRole } from "./roles";
import { TenantStore } from "./tenant";

// Creating and deleting tenants. Runs in the main process, which opens a
// tenant.db only here, to seed a new tenant.

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "ws";
}

export async function newTenantId(name: string, control: ControlStore): Promise<string> {
  for (;;) {
    const id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`;
    if (!await control.tenant(id)) return id;
  }
}

/** Creates a tenant: control row with its wrapped key, folder, and seeded settings. */
export async function createTenant(control: ControlStore, vault: Vault, name: string, opts: { id?: string; hostCredentials?: boolean; seed?: (w: Workspace) => void } = {}): Promise<string> {
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new HttpError(400, "name it first");
  const id = opts.id ?? (await newTenantId(clean, control));
  if (await control.tenant(id)) throw new HttpError(409, `${id} already exists`);
  const { key, wrapped } = vault.newTenantKey(id);
  mkdirSync(paths.tenant(id), { recursive: true, mode: 0o700 });
  const store = await TenantStore.open(id, key);
  try {
    const w = newWorkspace(clean, id);
    opts.seed?.(w);
    await writeWorkspace(store, w);
    await store.audit({ actor: "system", action: "tenant.created", target: id });
  } finally {
    store.close();
    key.fill(0);
  }
  await control.addTenant({ id, name: clean, wrapped_key: wrapped, host_credentials: EDITION === "personal" && !!opts.hostCredentials });
  return id;
}

export async function deleteTenant(control: ControlStore, id: string) {
  if (!await control.tenant(id)) throw new HttpError(404, `no workspace "${id}"`);
  await control.removeTenant(id);
  rmSync(paths.tenant(id), { recursive: true, force: true });
  await dropTenantDb(id);
  await dropTenantRole(control, id);
}

/** A fresh install starts with one workspace (Personal edition). */
export async function ensureDefaultTenant(control: ControlStore, vault: Vault) {
  if ((await control.tenants()).length || vault.locked || EDITION !== "personal") return;
  try {
    await createTenant(control, vault, "Personal", { id: "personal" });
  } catch (e) {
    // Another replica starting at the same moment made it first.
    if (!(await control.tenant("personal"))) throw e;
  }
}
