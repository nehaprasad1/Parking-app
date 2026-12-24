import { createHmac, timingSafeEqual } from "node:crypto";
import { UserError } from "./db";

export const razorpayOn = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

export async function createOrder(amount: number, receipt: string): Promise<string> {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const r = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { authorization: `Basic ${auth}`, "content-type": "application/json" },
    body: JSON.stringify({ amount, currency: "INR", receipt: receipt.slice(0, 40) }),
    signal: AbortSignal.timeout(10_000),
  }).catch((e) => void console.error("Razorpay could not be reached:", e.cause?.code ?? e.name));
  if (!r?.ok) {
    if (r) console.error("Razorpay order failed", r.status, await r.text());
    throw new UserError("Online payment is not working right now. Try again, or pay the guard.");
  }
  return (await r.json()).id;
}

export function signatureOk(body: string, signature: string, secret: string | undefined) {
  if (!secret) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(body).digest("hex"));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}
