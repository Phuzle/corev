import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseKubeConfig } from "../src/system/kubernetes";

const chart = join(import.meta.dir, "..", "deploy", "helm", "corev");
const helm = Bun.which("helm");
const render = async (...args: string[]) => {
  const p = Bun.spawn([helm!, "template", "demo", chart, ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, err, docs: code === 0 ? (Bun.YAML.parse(out) as any[]).flat().filter(Boolean) : [] };
};
/** What `helm install` prints at the end. No cluster, and not the one in anybody's kubeconfig either. */
const notes = async (...args: string[]) => {
  const p = Bun.spawn([helm!, "install", "demo", chart, "-n", "reviews", "--dry-run=client", ...args], { env: { ...process.env, KUBECONFIG: "/dev/null" }, stdout: "pipe", stderr: "ignore" });
  return (await new Response(p.stdout).text()).split("NOTES:")[1] ?? "";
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

  test("every pod waits a moment before it is told to stop, so one deleted at its start hears it", async () => {
    const all = (await Promise.all([render(...values("sqlite")), render(...values("postgres"))])).flatMap((r) => of(r.docs, "Deployment"));
    expect(all.map((d) => [d.metadata.name, d.spec.template.spec.containers[0].lifecycle.preStop.exec.command.join(" ")])).toEqual([
      ["demo-corev", "sleep 2"],
      ["demo-corev-web", "sleep 5"],
      ["demo-corev-worker", "sleep 2"],
    ]);
  }, SLOW);

  test("says how to get a setup link that works", async () => {
    const [one, many, personal] = await Promise.all([notes(...values("sqlite")), notes(...values("postgres")), notes("--set", "image.tag=t,edition=personal")]);
    expect(one).toContain("kubectl -n reviews exec deploy/demo-corev -- cat /data/corev/setup-link");
    // Of web pods that start together, only one has the link that works.
    expect(many).toContain("kubectl -n reviews exec deploy/demo-corev-web -- corev admin reset");
    expect(many).not.toContain("cat /data");
    expect(personal).not.toContain("setup");
  }, SLOW);

  test("the System page's rights: this release's Deployments and pods, for the web pods only", async () => {
    const { docs, err } = await render(...values("postgres"), "--set", "system.kubernetes=true");
    expect(err).toBe("");
    const [role, binding] = [of(docs, "Role")[0], of(docs, "RoleBinding")[0]];
    const two = ["demo-corev-web", "demo-corev-worker"];
    expect(role.rules.map((r: any) => [r.resources.join(), r.resourceNames ?? null, r.verbs.join()])).toEqual([
      ["deployments", two, "get"],
      ["deployments/scale", two, "get,patch"],
      ["horizontalpodautoscalers", two, "get"],
      ["pods", null, "list,delete"],
      ["pods", null, "list"],
    ]);
    expect(of(docs, "ClusterRole")).toEqual([]);
    const [web, worker] = two.map((n) => of(docs, "Deployment").find((d) => d.metadata.name === n).spec.template.spec);
    expect(binding.subjects).toEqual([expect.objectContaining({ kind: "ServiceAccount", name: web.serviceAccountName })]);
    expect([web.automountServiceAccountToken, worker.automountServiceAccountToken]).toEqual([true, false]);
    const env = (s: any) => s.containers[0].env.find((e: any) => e.name === "COREV_KUBERNETES")?.value;
    expect(parseKubeConfig(env(web))).toEqual({ release: "demo", web: { name: two[0]!, min: 1, max: 10 }, worker: { name: two[1]!, min: 1, max: 20 } });
    expect(env(worker)).toBeUndefined();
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
      [[...tag, ...key, "--set", "system.kubernetes=true"], "needs mode: replicas"],
      [[...values("postgres"), "--set", "system.kubernetes=true,serviceAccount.create=false"], "an account of corev's own"],
      [[...values("postgres"), "--set", "system.kubernetes=true,edition=personal"], "needs edition: enterprise"],
      [[...values("postgres"), "--set", "system.kubernetes=true,system.limits.worker.min=0"], "min is at least 1"],
      [[...values("postgres"), "--set", "system.kubernetes=true,web.autoscaling.enabled=false,web.replicas=11"], "outside system.limits.web"],
      [[...tag, ...key, "--set", "metrics.enabled=true"], "metrics.tokenSecret or metrics.allow"],
    ];
    const got = await Promise.all(cases.map(([args]) => render(...args)));
    got.forEach((r, i) => expect({ code: r.code, err: r.err }).toEqual({ code: 1, err: expect.stringContaining(cases[i]![1]) }));
  }, SLOW);
});
