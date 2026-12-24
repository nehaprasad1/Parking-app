import { tx, UserError } from "@/lib/db";
import { senderOf, time } from "@/lib/device";
import { gate } from "@/lib/parking";

/** { lotId, kind: "entry" | "exit", plate, confidence, at?, id? } -> { open, result, message, spot?, due? } */
export async function POST(req: Request) {
  const source = await senderOf(req);
  if (!source) return Response.json({ error: "Not allowed" }, { status: 401 });
  const b = await req.json().catch(() => null);
  if (!b || !Number.isInteger(b.lotId) || !["entry", "exit"].includes(b.kind) || typeof b.plate !== "string" || b.plate.length > 20 ||
      typeof b.confidence !== "number" || (b.id !== undefined && (typeof b.id !== "string" || b.id.length > 64)))
    return Response.json({ error: "Send lotId, kind, plate and confidence" }, { status: 400 });
  try {
    return Response.json(await tx((q) => gate(q, { id: b.id, lotId: b.lotId, kind: b.kind, plate: b.plate, confidence: b.confidence, at: time(b.at), source })));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
