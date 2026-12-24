import { tx, UserError } from "@/lib/db";
import { senderOf, time } from "@/lib/device";
import { reportSpots } from "@/lib/parking";

/** { lotId, spots: [{ code: "A1", occupied: true }], at? } */
export async function POST(req: Request) {
  if (!(await senderOf(req))) return Response.json({ error: "Not allowed" }, { status: 401 });
  const b = await req.json().catch(() => null);
  const ok = b && Number.isInteger(b.lotId) && Array.isArray(b.spots) && b.spots.length <= 300 &&
    b.spots.every((s: { code?: unknown; occupied?: unknown } | null) => typeof s?.code === "string" && typeof s.occupied === "boolean");
  if (!ok) return Response.json({ error: "Send lotId and spots" }, { status: 400 });
  try {
    await tx((q) => reportSpots(q, b.lotId, b.spots, time(b.at)));
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
