import { PayByPlate } from "@/components/client";
import { Phone } from "@/components/ui";
import { q } from "@/lib/db";

export default async function Pay({ searchParams }: { searchParams: Promise<{ lot?: string }> }) {
  const lots = await q<{ id: number; name: string }>("select id, name from lots where active order by name");
  return <Phone><h1>Pay by number plate</h1><p className="muted">No account needed.</p>
    <PayByPlate lots={lots} lot={Number((await searchParams).lot) || undefined} />
    <p className="muted">After paying, leave within 15 minutes. Need a hand? Ask the guard at the exit.</p></Phone>;
}
