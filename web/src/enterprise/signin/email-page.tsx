import type { InstanceEmailView } from "@shared/signin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ADMIN, call } from "./api";
import { InstanceEmailForm } from "./email-form";

// Settings → Instance → Email (instance admins): the SMTP server corev sends its own mail
// through: sign-in links and codes, invites and new-device notices.

const KEY = ["instance", "email"];

export default function Page() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => call<InstanceEmailView>(ADMIN, "/email") });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Instance email" description="The mail server corev uses for sign-in links and codes, invites and new-device notices. Workspace alerts have their own email settings." />
      {q.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Couldn't load the email settings</AlertTitle>
          <AlertDescription>
            {q.error.message}{" "}
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => q.refetch()}>
              <RefreshCw data-icon="inline-start" /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : !q.data ? (
        <Skeleton className="h-96 rounded-xl" aria-busy />
      ) : (
        <InstanceEmailForm
          key={q.data.updated_at ?? 0}
          target={ADMIN}
          settings={q.data}
          onSaved={(s) => {
            qc.setQueryData(KEY, s);
            void qc.invalidateQueries({ queryKey: ["instance", "signin"] });
          }}
        />
      )}
    </div>
  );
}
