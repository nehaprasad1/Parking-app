import { FindParking, Refresh } from "@/components/client";
import { Phone } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { q, tx } from "@/lib/db";
import { lotsWithSpace } from "@/lib/parking";

export default async function Park() {
  const u = await requireUser();
  const cars = await q<{ id: number; plate: string }>("select id, plate from vehicles where user_id = $1 and verified order by id", [u.id]);
  return <Phone tab="/park"><Refresh /><FindParking lots={await tx(lotsWithSpace)} cars={cars} /></Phone>;
}
