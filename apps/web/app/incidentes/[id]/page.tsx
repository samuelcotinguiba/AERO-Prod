import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { IncidentView } from "@/components/incidents/incident-view";
import { getIncident } from "@/lib/incidents-server";

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getIncident(id);
  // Not found and "not yours" look the same: no leaking which ids exist.
  if (!d) notFound();
  return (
    <AppShell active="incidents" transitionKey={`inc-${d.id}`}>
      <IncidentView d={d} />
    </AppShell>
  );
}
