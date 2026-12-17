import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { binaryGuard } from "../src/self";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function binary() {
  dir = mkdtempSync(join(tmpdir(), "corev-self-"));
  const path = join(dir, "corev");
  writeFileSync(path, "v1");
  return path;
}

describe("binaryGuard", () => {
  test("passes while the binary is unchanged", () => {
    const check = binaryGuard(binary());
    expect(check).not.toThrow();
    expect(check).not.toThrow();
  });

  test("refuses after the binary is replaced by a new file", () => {
    const path = binary();
    const check = binaryGuard(path);
    writeFileSync(`${path}.new`, "v2 with more bytes");
    renameSync(`${path}.new`, path);
    expect(check).toThrow(/binary changed/);
  });

  test("refuses after the binary is rewritten in place", () => {
    const path = binary();
    const check = binaryGuard(path);
    writeFileSync(path, "v2 with more bytes");
    expect(check).toThrow(/binary changed/);
  });

  test("refuses after the binary is removed", () => {
    const path = binary();
    const check = binaryGuard(path);
    rmSync(path);
    expect(check).toThrow(/binary changed/);
  });
});
