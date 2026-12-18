import { expect, test } from "bun:test";
import { ciDoctorReply } from "../../src/connectors/mock-ci";
import type { ChatRequest } from "../../src/connectors/types";

const ask = (log: string) =>
  ({
    model: "mock",
    output_name: "ci_doctor",
    messages: [{ role: "user", content: `<ci_check change="1" name="test (windows-latest)" class="new">\n<log_tail>\n${log}\n</log_tail>\n</ci_check>` }],
  }) as unknown as ChatRequest;

test("the mock CI doctor names the failing line, not a passing or skipped test whose name says 'failed'", () => {
  const log = [
    "2026-12-18T04:45:01Z (skip) gh login in the workspace's sandbox > a failed login says why",
    "2026-12-18T04:45:02Z (pass) PostgreSQL > an unreachable server gets an error that says what to check",
    "2026-12-18T04:45:03Z error: expect(received).toBe(expected)",
    "2026-12-18T04:45:03Z (fail) local repos in Enterprise > an instance admin allows a folder",
  ].join("\n");
  const reply = JSON.parse(ciDoctorReply(ask(log))!);
  expect(reply.checks[0].cause).toBe("Fails at `2026-12-18T04:45:03Z error: expect(received).toBe(expected)`.");
});
