import { tx } from "@/lib/db";
import { settle } from "@/lib/parking";
import { signatureOk } from "@/lib/razorpay";

/** Razorpay webhook (payment.captured). Catches payments where the browser closed early. */
export async function POST(req: Request) {
  const body = await req.text();
  if (!signatureOk(body, req.headers.get("x-razorpay-signature") ?? "", process.env.RAZORPAY_WEBHOOK_SECRET))
    return Response.json({ error: "Bad signature" }, { status: 401 });
  const e = JSON.parse(body);
  const p = e.payload?.payment?.entity;
  if (e.event === "payment.captured" && p?.order_id)
    await tx(async (q) => {
      const [pay] = await q("select id from payments where order_id = $1", [p.order_id]);
      if (pay) await settle(q, pay.id, "razorpay", p.id);
    });
  return Response.json({ ok: true });
}
