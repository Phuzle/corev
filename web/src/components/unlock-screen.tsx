import { useQueryClient } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useApp } from "@/lib/state";

export function UnlockScreen() {
  const { meta } = useApp();
  const qc = useQueryClient();
  const [pass, setPass] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/vault/unlock", { body: { passphrase: pass } });
      setPass("");
      await qc.invalidateQueries();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-svh w-full items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-lg bg-muted">
            <LockKeyhole className="size-5" />
          </div>
          <CardTitle>corev is locked</CardTitle>
          <CardDescription>Your keys and reviews are encrypted with your passphrase. Enter it to unlock this computer's corev.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <Field>
              <FieldLabel htmlFor="passphrase">Passphrase</FieldLabel>
              <Input id="passphrase" type="password" autoComplete="current-password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} />
            </Field>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" className="w-full" disabled={!pass || busy}>
              {busy && <Spinner />} Unlock
            </Button>
          </form>
        </CardContent>
      </Card>
      <p className="fixed bottom-4 text-xs text-muted-foreground">corev {meta?.version} · {meta?.copyright}</p>
    </main>
  );
}
