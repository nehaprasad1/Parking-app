import { createHash, timingSafeEqual } from "node:crypto";
import { currentUser } from "./auth";

/** Cameras use the shared key. A signed-in admin may also send readings, which the simulator uses. */
export async function senderOf(req: Request): Promise<"camera" | "simulated" | null> {
  const sent = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (sent) {
    const key = process.env.GATE_KEY;
    const h = (s: string) => createHash("sha256").update(s).digest();
    return key && timingSafeEqual(h(sent), h(key)) ? "camera" : null;
  }
  return (await currentUser())?.is_admin ? "simulated" : null;
}
export const time = (v: unknown) => {
  const d = typeof v === "string" ? new Date(v) : null;
  return d && !isNaN(+d) ? d : undefined;
};
