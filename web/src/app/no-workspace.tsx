import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FolderPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/client";

export default function NoWorkspace() {
  const [name, setName] = useState("Personal");
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const w = await api<{ id: string }>("/api/workspaces", { body: { name } });
      await qc.invalidateQueries({ queryKey: ["meta"] });
      await navigate({ to: "/w/$ws", params: { ws: w.id } });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderPlus />
          </EmptyMedia>
          <EmptyTitle>Create a workspace</EmptyTitle>
          <EmptyDescription>Each workspace keeps its own keys, repos and reviews, fully apart from the others.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <form onSubmit={submit} className="flex w-full max-w-sm gap-2">
            <Input aria-label="Workspace name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <Button type="submit" disabled={!name.trim() || busy}>
              {busy && <Spinner />} Create
            </Button>
          </form>
        </EmptyContent>
      </Empty>
    </main>
  );
}
