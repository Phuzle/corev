import { existsSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { paths } from "../paths";
import { dbConfig, redact } from "../store/config";
import { ControlStore } from "../store/control";
import { issueResetToken, saveResetLink, setupUrl } from "./signin/setup";

// `corev-enterprise admin reset`: the way back in when every admin left, or none can sign in.
// It opens the data folder (or $COREV_DATABASE_URL) itself. There is no route for it, so it works
// only for whoever can already run commands as corev's user on its machine. A running server picks
// the link up without a restart: it reads the setting on every use.

const HELP = `corev-enterprise admin: get back in when no instance admin can sign in.

Usage:
  corev-enterprise admin reset     print a new one-time setup link; whoever signs in through it
                                   becomes an instance admin

Options:
  --public-port=N                  the port in the link when no public URL is set (or --port=N)

Run it on the machine corev runs on, as the user it runs as and with the same COREV_HOME or
COREV_DATABASE_URL. In Docker: docker exec <container> corev-enterprise admin reset
corev can stay running. The link works once, for 24 hours, and existing admins stay admins.`;

const OPTIONS = /^--(public-port|port)=\d{1,5}$/;

/** Returns the exit code. */
export async function runAdminCli(argv: string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const [sub, ...rest] = argv;
  if (sub !== "reset") {
    console.error(sub ? `corev: unknown command "admin ${sub}" (corev-enterprise admin --help)` : HELP);
    return 2;
  }
  const bad = rest.find((a) => !OPTIONS.test(a));
  if (bad !== undefined) {
    console.error(`corev: unknown option ${bad} (corev-enterprise admin --help)`);
    return 2;
  }
  let control: ControlStore | undefined;
  try {
    // A mistyped COREV_HOME would otherwise make a new, empty corev there and a link that opens nothing.
    if (!dbConfig() && !existsSync(paths.control)) {
      console.error(`corev: there's no corev data in ${paths.dir}: run this as the user corev runs as, with the same COREV_HOME`);
      return 1;
    }
    control = await ControlStore.open();
    const { t } = control.orm;
    const admins = (await control.orm.db.select({ id: t.users.id }).from(t.users).where(and(eq(t.users.instance_admin, 1), eq(t.users.disabled, 0)))).length;
    const c = control;
    const token = await c.orm.tx(async (db) => {
      const made = await issueResetToken(c, db);
      await c.audit({ actor: "cli", action: "instance.admin_reset", detail: { admins } }, db);
      return made;
    });
    console.log(saveResetLink(await setupUrl(c, token, rest)));
    return 0;
  } catch (e) {
    console.error(`corev: ${redact((e as Error).message)}`);
    return 1;
  } finally {
    control?.close();
  }
}
