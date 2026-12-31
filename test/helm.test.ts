import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const chart = join(import.meta.dir, "..", "deploy", "helm", "corev");
const helm = Bun.which("helm");
const render = async (...args: string[]) => {
  const p = Bun.spawn([helm!, "template", "demo", chart, ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, err, docs: code === 0 ? (Bun.YAML.parse(out) as any[]).flat().filter(Boolean) : [] };
};
const values = (name: string) => ["-f", join(chart, "ci", `${name}-values.yaml`)];
const of = (docs: any[], kind: string) => docs.filter((d) => d.kind === kind);
const envOf = (d: any) => Object.fromEntries(d.spec.template.spec.containers[0].env.map((e: any) => [e.name, e.value ?? e.valueFrom]));

// The first helm start on a fresh CI runner can take longer than the usual 5 seconds.
const SLOW = 60_000;

describe.if(!!helm)("the Helm chart", () => {
  test("one pod with SQLite on a volume that outlives the release", async () => {
    const { docs, err } = await render(...values("sqlite"));
    expect(err).toBe("");
    const [d, ...more] = of(docs, "Deployment");
    expect(more).toEqual([]);
    expect(d.spec).toMatchObject({ replicas: 1, strategy: { type: "Recreate" } });
    expect(d.spec.template.spec.containers[0].args.join(" ")).not.toContain("--role");
    expect(of(docs, "PersistentVolumeClaim")[0].metadata.annotations["helm.sh/resource-policy"]).toBe("keep");
    expect(d.spec.template.spec.volumes[0].persistentVolumeClaim.claimName).toBe(of(docs, "PersistentVolumeClaim")[0].metadata.name);
    expect(of(docs, "NetworkPolicy")).toEqual([]);
  }, SLOW);

  test("web and worker pods: people reach web, only web reaches workers, and a worker gets time to finish", async () => {
    const { docs } = await render(...values("postgres"));
    const [web, worker] = ["web", "worker"].map((r) => of(docs, "Deployment").find((d) => d.metadata.name === `demo-corev-${r}`));
    expect(web.spec.template.spec.containers[0].args).toContain("--role=web");
    expect(worker.spec.template.spec.containers[0].args).toContain("--role=worker");
    expect(web.spec.replicas).toBeUndefined(); // the autoscaler's
    expect(worker.spec.template.spec.terminationGracePeriodSeconds).toBeGreaterThan(Number(envOf(worker).COREV_DRAIN_SECONDS));
    expect(envOf(web)).toMatchObject({ COREV_ALLOWED_HOSTS: "corev.example.com", COREV_PUBLIC_PORT: "443", COREV_TRUST_PROXY: "1" });
    expect(envOf(worker).COREV_TRUST_PROXY).toBeUndefined();
    const labels = web.spec.template.metadata.labels;
    expect(labels).toMatchObject(of(docs, "Service")[0].spec.selector);
    const policy = of(docs, "NetworkPolicy")[0].spec;
    expect(worker.spec.template.metadata.labels).toMatchObject(policy.podSelector.matchLabels);
    expect(policy.ingress[0].from).toEqual([{ podSelector: { matchLabels: expect.objectContaining({ "app.kubernetes.io/component": "web" }) } }]);
    expect(docs.every((d) => !["Role", "RoleBinding", "ClusterRole", "Secret"].includes(d.kind))).toBe(true);
    for (const d of [web, worker]) expect(d.spec.template.spec).toMatchObject({ automountServiceAccountToken: false, containers: [{ securityContext: { readOnlyRootFilesystem: true } }] });
  }, SLOW);

  test("refuses what can't work or isn't safe", async () => {
    const tag = ["--set", "image.tag=t"];
    const key = ["--set", "masterKey.existingSecret=k"];
    const cases: [string[], string][] = [
      [tag, "needs a master key"],
      [key, "no release yet"],
      [[...tag, ...key, "--set", "mode=replicas"], "needs PostgreSQL"],
      [[...tag, "--set", "edition=personal,mode=replicas,database.url=postgres://db/corev"], "a master key all pods share"],
      [[...tag, ...key, "--set", `database.url=postgres://corev:${["pass", "word"].join("")}@db/corev`], "has a password in it"],
      [[...tag, "--set", "edition=personal,ingress.enabled=true,host=c.example.com"], "no sign-in"],
      [[...tag, ...key, "--set", "ingress.enabled=true"], "needs host"],
      [[...tag, ...key, "--set", "metrics.enabled=true"], "metrics.tokenSecret or metrics.allow"],
    ];
    const got = await Promise.all(cases.map(([args]) => render(...args)));
    got.forEach((r, i) => expect({ code: r.code, err: r.err }).toEqual({ code: 1, err: expect.stringContaining(cases[i]![1]) }));
  }, SLOW);
});
