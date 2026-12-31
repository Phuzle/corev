import { hkdfSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { checkVerifier, deriveKey, makeVerifier, newKey, openText, seal, unwrapKey, wrapKey } from "./crypto";
import { EDITION, IS_DEV } from "./edition";
import { HttpError } from "./exec";
import { paths } from "./paths";
import type { ControlStore } from "./store/control";
import type { OrmDb } from "./store/orm";

// The master key wraps each tenant's data key. Where it comes from:
//   env:        COREV_MASTER_KEY (base64 or hex, 32 bytes) or COREV_MASTER_KEY_FILE
//   passphrase: derived with scrypt; corev starts locked until someone unlocks it
//   file:       master.key next to control.db (Personal default), mode 0600
// Enterprise requires env (a file is allowed only in dev builds).

export type VaultMode = "env" | "passphrase" | "file";

const PASSPHRASE_KEY = "vault.passphrase";

interface PassphraseMeta {
  salt: string;
  verifier: string;
}

function parseKey(s: string, where: string): Buffer {
  const t = s.trim();
  const k = /^[0-9a-f]{64}$/i.test(t) ? Buffer.from(t, "hex") : Buffer.from(t, "base64");
  if (k.length !== 32) throw new Error(`${where} must be 32 bytes, as 64 hex characters or base64 (try: openssl rand -base64 32)`);
  return k;
}

export class Vault {
  mode: VaultMode;
  private kek: Buffer | null = null;

  /** Reads how the master key is kept (the passphrase's salt and verifier live in control.db). */
  static async open(control: ControlStore): Promise<Vault> {
    return new Vault(control, await control.getSetting<PassphraseMeta>(PASSPHRASE_KEY));
  }

  private constructor(
    private control: ControlStore,
    private meta: PassphraseMeta | undefined,
  ) {
    const env = process.env.COREV_MASTER_KEY;
    const envFile = process.env.COREV_MASTER_KEY_FILE;
    if (env || envFile) {
      this.mode = "env";
      this.kek = env ? parseKey(env, "COREV_MASTER_KEY") : parseKey(readFileSync(envFile!, "utf8"), `COREV_MASTER_KEY_FILE (${envFile})`);
      return;
    }
    if (meta) {
      this.mode = "passphrase";
      return;
    }
    if (EDITION === "enterprise" && !IS_DEV) {
      throw new Error("corev-enterprise needs a master key: set COREV_MASTER_KEY or COREV_MASTER_KEY_FILE (create one with: openssl rand -base64 32)");
    }
    this.mode = "file";
    if (existsSync(paths.masterKey)) this.kek = parseKey(readFileSync(paths.masterKey, "utf8"), paths.masterKey);
    else this.kek = this.writeKeyFile(newKey());
  }

  get locked() {
    return !this.kek;
  }

  /** The key replicas seal their messages to each other with (src/cluster/wire.ts): the same on all, as the master key is. */
  replicaKey(): Buffer {
    return Buffer.from(hkdfSync("sha256", this.need(), "", "corev replicas v1", 32));
  }

  get hasPassphrase() {
    return this.mode === "passphrase";
  }

  private writeKeyFile(k: Buffer): Buffer {
    mkdirSync(dirname(paths.masterKey), { recursive: true, mode: 0o700 });
    writeFileSync(paths.masterKey, k.toString("base64") + "\n", { mode: 0o600 });
    if (process.platform !== "win32") chmodSync(paths.masterKey, 0o600);
    return k;
  }

  private need(): Buffer {
    if (!this.kek) throw new HttpError(423, "corev is locked: unlock it with your passphrase");
    return this.kek;
  }

  unlock(passphrase: string): boolean {
    const meta = this.meta;
    if (!meta) return !this.locked;
    const k = deriveKey(passphrase, Buffer.from(meta.salt, "base64"));
    if (!checkVerifier(k, meta.verifier)) return false;
    this.kek = k;
    return true;
  }

  lock() {
    if (this.mode === "passphrase") this.kek = null;
  }

  /** Sets or changes the passphrase. Re-wraps every tenant key under the new master key. */
  async setPassphrase(next: string, current?: string) {
    if (this.mode === "env") throw new HttpError(400, "the master key comes from COREV_MASTER_KEY; a passphrase can't replace it");
    if (next.length < 10) throw new HttpError(400, "use a passphrase of at least 10 characters");
    if (this.mode === "passphrase" && !this.unlock(current ?? "")) throw new HttpError(403, "the current passphrase is wrong");
    const old = this.need();
    const salt = newKey().subarray(0, 16);
    const k = deriveKey(next, salt);
    const meta: PassphraseMeta = { salt: salt.toString("base64"), verifier: makeVerifier(k) };
    await this.rewrap(old, k, (db) => this.control.setSetting(PASSPHRASE_KEY, meta, db));
    rmSync(paths.masterKey, { force: true });
    this.meta = meta;
    this.mode = "passphrase";
    this.kek = k;
  }

  /** Back to a key file: corev starts unlocked again. */
  async removePassphrase(current: string) {
    if (this.mode !== "passphrase") return;
    if (!this.unlock(current)) throw new HttpError(403, "the passphrase is wrong");
    const old = this.need();
    const k = newKey();
    this.writeKeyFile(k);
    await this.rewrap(old, k, (db) => this.control.setSetting(PASSPHRASE_KEY, undefined, db));
    this.meta = undefined;
    this.mode = "file";
    this.kek = k;
  }

  private async rewrap(oldKek: Buffer, newKek: Buffer, also: (db: OrmDb) => Promise<void>) {
    await this.control.orm.tx(async (db) => {
      for (const t of await this.control.tenants(db)) {
        await this.control.updateTenant(t.id, { wrapped_key: wrapKey(newKek, unwrapKey(oldKek, t.wrapped_key, t.id), t.id) }, db);
      }
      await also(db);
    });
  }

  newTenantKey(tenant: string): { key: Buffer; wrapped: string } {
    const key = newKey();
    return { key, wrapped: wrapKey(this.need(), key, tenant) };
  }

  /** Instance-wide secrets (Enterprise sign-in client secrets, instance SMTP), sealed with the master key and bound to their name. */
  sealInstance(name: string, plain: string): string {
    return seal(this.need(), plain, `instance:${name}`);
  }

  openInstance(name: string, sealed: string): string {
    return openText(this.need(), sealed, `instance:${name}`);
  }

  async tenantKey(tenant: string): Promise<Buffer> {
    const t = await this.control.tenant(tenant);
    if (!t) throw new HttpError(404, `no such ${tenant}`);
    return unwrapKey(this.need(), t.wrapped_key, tenant);
  }
}
