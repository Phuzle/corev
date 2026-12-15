// Build-time facts. Release builds inline COREV_BUILD_* (bun build --env='COREV_BUILD_*'),
// so `EDITION === "enterprise"` branches are dropped from the personal binary.

export type Edition = "personal" | "enterprise";

export const EDITION: Edition = process.env.COREV_BUILD_EDITION === "enterprise" ? "enterprise" : "personal";
export const VERSION = process.env.COREV_BUILD_VERSION ?? "0.0.0-dev";
export const COPYRIGHT = `© ${process.env.COREV_BUILD_YEAR ?? "2026"} Phuzle Labs`;

/** corev's public site, with no trailing slash. One value for the binary and the site build (CI sets it from the
 *  COREV_SITE_URL Actions variable); corev.phuzle.com until the new address resolves. */
export const SITE_URL = (process.env.COREV_BUILD_SITE_URL || "https://corev.phuzle.com").replace(/\/+$/, "");

/** Source checkouts, or COREV_DEV=1: enables the mock model and `corev dev …`. */
export const IS_DEV = !process.env.COREV_BUILD_VERSION || process.env.COREV_DEV === "1";

/** What a tenant is called in this edition's UI and messages. */
export const TENANT_WORD = EDITION === "enterprise" ? "organization" : "workspace";
