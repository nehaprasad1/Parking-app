import { randomUUID } from "node:crypto";
import { charge, due, EXIT_WINDOW_MIN, type Period, type Rate } from "./billing";
import { UserError, type Q, type Row } from "./db";
import { cleanPlate, looksValid, showPlate } from "./plate";

export const HOLD_MIN = 30;
export const MIN_CONFIDENCE = 0.8;
const mins = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

/** Locks the lot, so two cars can never be handed the same spot. */
async function lockLot(q: Q, id: number): Promise<Row> {
  const [lot] = await q("select * from lots where id = $1 and active for update", [id]);
  if (!lot) throw new UserError("That lot was not found.");
  return lot;
}
/** The simulator lot runs on its own fast clock. Every other lot uses real time. */
export const lotNow = (lot: Row): Date => (lot.sim_now ? new Date(lot.sim_now) : new Date());

const expireHolds = (q: Q, lotId: number, now: Date) =>
  q("update parkings set status = 'expired' where lot_id = $1 and status = 'reserved' and hold_until < $2", [lotId, now]);

async function freeSpot(q: Q, lotId: number): Promise<number | null> {
  const [s] = await q(
    `select id from spots s where lot_id = $1 and active and not occupied
       and not exists (select 1 from parkings p where p.spot_id = s.id and p.status in ('reserved','active'))
     order by ord limit 1`, [lotId]);
  return s?.id ?? null;
}

export type SpotView = { code: string; state: "Free" | "Held" | "Taken" };
export async function lotSpots(q: Q, lot: Row): Promise<SpotView[]> {
  await expireHolds(q, lot.id, lotNow(lot));
  const rows = await q(
    `select s.code, s.occupied, p.status from spots s
       left join parkings p on p.spot_id = s.id and p.status in ('reserved','active')
     where s.lot_id = $1 and s.active order by left(s.code, 1), substr(s.code, 2)::int`, [lot.id]);
  return rows.map((r) => ({
    code: r.code,
    // Without an overhead camera, a car that has entered counts as parked.
    state: r.occupied || (r.status === "active" && !lot.spot_camera) ? "Taken" : r.status ? "Held" : "Free",
  }));
}

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * r) / 2) ** 2 +
    Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLng - aLng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export async function lotsWithSpace(q: Q) {
  const lots = await q("select * from lots where active order by name");
  const out = [];
  for (const lot of lots) {
    const spots = await lotSpots(q, lot);
    out.push({
      id: lot.id as number, name: lot.name as string, address: lot.address as string, city: lot.city as string,
      lat: lot.lat as number, lng: lot.lng as number, rate: lot.rate_paise as number,
      total: spots.length, free: spots.filter((s) => s.state === "Free").length,
    });
  }
  return out;
}

export async function reserve(q: Q, userId: number, vehicleId: number, lotId: number) {
  const lot = await lockLot(q, lotId);
  const now = lotNow(lot);
  const [v] = await q("select * from vehicles where id = $1 and user_id = $2 for update", [vehicleId, userId]);
  if (!v) throw new UserError("Choose one of your cars.");
  if (!v.verified) throw new UserError("Staff still need to approve this car.");
  await expireHolds(q, lotId, now);
  const [live] = await q("select 1 from parkings where plate = $1 and status in ('reserved','active')", [v.plate]);
  if (live) throw new UserError("This car already has a spot.");
  const spot = await freeSpot(q, lotId);
  if (!spot) throw new UserError("That lot just filled up. Pick another one.");
  await q(
    `insert into parkings (lot_id, spot_id, plate, user_id, vehicle_id, status, hold_until, rate_paise, day_cap_paise, grace_min)
     values ($1,$2,$3,$4,$5,'reserved',$6,$7,$8,$9)`,
    [lotId, spot, v.plate, userId, v.id, mins(now, HOLD_MIN), lot.rate_paise, lot.day_cap_paise, lot.grace_min]);
}

/** While a car waits at the exit its bill stands still. After 15 minutes we assume it went back to park. */
const atExit = (p: Row, now: Date): Date | null =>
  p.waiting_at && now.getTime() - p.waiting_at.getTime() <= EXIT_WINDOW_MIN * 60_000 ? p.waiting_at : null;

export async function bill(q: Q, p: Row, now: Date) {
  const passes = p.vehicle_id
    ? await q<Period>("select starts_at, ends_at from passes where vehicle_id = $1", [p.vehicle_id]) : [];
  const total = p.entered_at ? charge(p as unknown as Rate, p.entered_at, p.exited_at ?? atExit(p, now) ?? now, passes) : 0;
  return { total, due: p.status === "active" ? due(total, p.paid_paise, p.exit_by, now) : 0 };
}

async function finish(q: Q, p: Row, now: Date) {
  await q("update parkings set status = 'done', exited_at = $2, waiting_at = null where id = $1", [p.id, now]);
}

export type GateInput = {
  id?: string; lotId: number; kind: "entry" | "exit"; plate: string;
  confidence?: number | null; source: "camera" | "simulated" | "staff"; at?: Date;
};
export type GateResult = { id: string; result: string; message: string; open: boolean; spot?: string | null; due?: number };
const OPENS = new Set(["entered", "left"]);

/** Every plate reading comes through here, whether it is from a camera, the simulator or staff. */
export async function gate(q: Q, input: GateInput): Promise<GateResult> {
  const lot = await lockLot(q, input.lotId);
  const id = input.id ?? randomUUID();
  const [seen] = await q("select * from events where id = $1", [id]);
  if (seen) return { id, result: seen.result, message: seen.message, open: OPENS.has(seen.result) };

  let now = lotNow(lot);
  if (input.at) {
    if (input.at < now) {
      if (now.getTime() - input.at.getTime() < 24 * 3_600_000) now = input.at; // the reading arrived late
    } else if (lot.sim_now) {
      now = input.at;
      await q("update lots set sim_now = $2 where id = $1", [lot.id, now]);
    }
  }
  const plate = cleanPlate(input.plate);
  const save = async (result: string, message: string, review = false, extra: Partial<GateResult> = {}) => {
    await q(
      `insert into events (id, lot_id, kind, plate, confidence, source, at, result, message, review)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, lot.id, input.kind, plate, input.confidence ?? null, input.source, now, result, message, review]);
    return { id, result, message, open: OPENS.has(result), ...extra };
  };

  if (!plate && input.source === "staff") throw new UserError("Type the plate or token number.");
  if (input.source !== "staff" && (!looksValid(plate) || (input.confidence ?? 1) < MIN_CONFIDENCE))
    return save("unclear", `${input.kind === "entry" ? "Entry" : "Exit"} camera could not read the plate clearly.`, true);

  await expireHolds(q, lot.id, now);
  const [visit] = await q(
    "select * from parkings where lot_id = $1 and plate = $2 and status in ('reserved','active') for update", [lot.id, plate]);

  if (input.kind === "entry") {
    if (visit?.status === "active") {
      if (now.getTime() - visit.entered_at.getTime() < 120_000) return save("repeat", "Same car read twice. Ignored.");
      return save("inside", "This plate is already inside. Its exit may have been missed.", true);
    }
    let spot: number | null = visit?.spot_id ?? null;
    if (visit) {
      const [s] = await q("select occupied, active from spots where id = $1", [spot]);
      if (!s?.active || s.occupied) spot = await freeSpot(q, lot.id); // someone else took the held spot
      await q("update parkings set status = 'active', entered_at = $2, spot_id = $3, hold_until = null where id = $1", [visit.id, now, spot]);
    } else {
      spot = await freeSpot(q, lot.id);
      if (!spot) return save("full", "The lot is full.");
      const [v] = await q("select id, user_id from vehicles where plate = $1 and verified", [plate]);
      await q(
        `insert into parkings (lot_id, spot_id, plate, user_id, vehicle_id, status, entered_at, rate_paise, day_cap_paise, grace_min)
         values ($1,$2,$3,$4,$5,'active',$6,$7,$8,$9)`,
        [lot.id, spot, plate, v?.user_id ?? null, v?.id ?? null, now, lot.rate_paise, lot.day_cap_paise, lot.grace_min]);
    }
    const [s] = spot ? await q("select code from spots where id = $1", [spot]) : [];
    return save("entered", s ? `Go to spot ${s.code}.` : "Welcome. Ask staff for a spot.", false, { spot: s?.code ?? null });
  }

  if (visit?.status !== "active") return save("no_entry", "No entry was recorded for this plate.", true);
  const b = await bill(q, visit, now);
  if (b.due > 0) {
    await q("update parkings set waiting_at = $2 where id = $1", [visit.id, atExit(visit, now) ?? now]);
    return save("unpaid", "Payment is needed before the barrier opens.", false, { due: b.due });
  }
  await finish(q, visit, now);
  return save("left", "Thank you. Drive safely.");
}

/** Overhead camera report: which spots have a car on them. */
export async function reportSpots(q: Q, lotId: number, seen: { code: string; occupied: boolean }[], at?: Date) {
  const lot = await lockLot(q, lotId);
  if (at && lot.sim_now && at > lotNow(lot)) await q("update lots set sim_now = $2 where id = $1", [lotId, at]);
  if (!lot.spot_camera) await q("update lots set spot_camera = true where id = $1", [lotId]);
  for (const s of seen) {
    const [spot] = await q(
      "update spots set occupied = $3 where lot_id = $1 and code = $2 and occupied <> $3 returning id", [lotId, s.code, s.occupied]);
    if (!spot || !s.occupied) continue;
    const [mine] = await q("update parkings set parked = true where spot_id = $1 and status = 'active' returning id", [spot.id]);
    if (mine) continue;
    // Parked somewhere else: move the record if only one car can explain it.
    const [holder] = await q("select 1 from parkings where spot_id = $1 and status = 'reserved'", [spot.id]);
    const looking = await q("select id from parkings where lot_id = $1 and status = 'active' and not parked", [lotId]);
    if (!holder && looking.length === 1)
      await q("update parkings set spot_id = $2, parked = true where id = $1", [looking[0].id, spot.id]);
  }
}

// ---- Payments

export async function parkingDue(q: Q, plate: string, lotId: number) {
  const [p] = await q(
    `select p.*, l.sim_now from parkings p join lots l on l.id = p.lot_id
     where p.plate = $1 and p.lot_id = $2 and p.status = 'active'`, [cleanPlate(plate), lotId]);
  if (!p) throw new UserError("No car with that plate is parked here. Check the number, or ask the guard.");
  return { parking: p, amount: (await bill(q, p, lotNow(p))).due };
}

export async function newPayment(q: Q, p: { kind: "parking" | "pass"; parkingId?: number; vehicleId?: number; amount: number }) {
  const id = randomUUID();
  await q("insert into payments (id, kind, parking_id, vehicle_id, amount_paise) values ($1,$2,$3,$4,$5)",
    [id, p.kind, p.parkingId ?? null, p.vehicleId ?? null, p.amount]);
  return id;
}

/** Marks a payment as paid once, however many times it is called. */
export async function settle(q: Q, paymentId: string, method: string, reference: string | null) {
  const [pay] = await q(
    "update payments set status = 'paid', method = $2, reference = $3, paid_at = now() where id = $1 and status = 'created' returning *",
    [paymentId, method, reference]);
  if (!pay) return;
  if (pay.kind === "pass") {
    const [last] = await q("select max(ends_at) as ends_at from passes where vehicle_id = $1", [pay.vehicle_id]);
    const from = last?.ends_at && last.ends_at > new Date() ? last.ends_at : new Date();
    await q("insert into passes (vehicle_id, starts_at, ends_at) values ($1,$2,$3)", [pay.vehicle_id, from, mins(from, 30 * 1440)]);
    return;
  }
  const [p] = await q("select lot_id from parkings where id = $1", [pay.parking_id]);
  const now = lotNow(await lockLot(q, p.lot_id));
  const [v] = await q("update parkings set paid_paise = paid_paise + $2, exit_by = $3 where id = $1 returning *",
    [pay.parking_id, pay.amount_paise, mins(now, EXIT_WINDOW_MIN)]);
  if (v.status === "active" && atExit(v, now)) await finish(q, v, now); // already at the barrier
}

// ---- Staff

export async function takeCash(q: Q, parkingId: number) {
  const [p] = await q("select p.*, l.sim_now from parkings p join lots l on l.id = p.lot_id where p.id = $1 and p.status = 'active'", [parkingId]);
  if (!p) throw new UserError("That car has already left.");
  const b = await bill(q, p, lotNow(p));
  if (b.due > 0) await settle(q, await newPayment(q, { kind: "parking", parkingId, amount: b.due }), "cash", null);
}

async function openReview(q: Q, eventId: string) {
  const [e] = await q("select * from events where id = $1 and review for update", [eventId]);
  if (!e) throw new UserError("Someone has already dealt with this.");
  await q("update events set review = false where id = $1", [eventId]);
  return e;
}
export const dismiss = async (q: Q, eventId: string) => void (await openReview(q, eventId));

/** Staff typed the right plate, so replay the reading at its original time. */
export async function fixPlate(q: Q, eventId: string, plate: string) {
  const e = await openReview(q, eventId);
  return gate(q, { lotId: e.lot_id, kind: e.kind, plate, source: "staff", at: e.at });
}

/** Exit with no entry: bill from the time staff agree on, or the lost ticket fee. */
export async function missedEntry(q: Q, eventId: string, hours: number | null) {
  const e = await openReview(q, eventId);
  const lot = await lockLot(q, e.lot_id);
  const now = lotNow(lot);
  const entered = hours ? mins(now, -hours * 60) : now;
  const [p] = await q(
    `insert into parkings (lot_id, plate, status, entered_at, exited_at, waiting_at, rate_paise, day_cap_paise, grace_min)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [lot.id, e.plate, hours ? "active" : "done", entered, hours ? null : now, hours ? now : null,
      lot.rate_paise, lot.day_cap_paise, lot.grace_min]);
  if (!hours && lot.lost_fee_paise > 0)
    await settle(q, await newPayment(q, { kind: "parking", parkingId: p.id, amount: lot.lost_fee_paise }), "cash", "Lost ticket fee");
}

/** Lays spots out in rows of ten (A1 to A10, B1 ...). Column 1 is nearest the gate. */
export async function setSpotCount(q: Q, lotId: number, count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 260) throw new UserError("Spots must be between 1 and 260.");
  const want = Array.from({ length: count }, (_, i) => ({ code: String.fromCharCode(65 + Math.floor(i / 10)) + ((i % 10) + 1), ord: (i % 10) * 26 + Math.floor(i / 10) }));
  const codes = new Set(want.map((w) => w.code));
  for (const s of await q("select id, code, occupied from spots where lot_id = $1 and active", [lotId])) {
    if (codes.has(s.code)) continue;
    const [busy] = await q("select 1 from parkings where spot_id = $1 and status in ('reserved','active')", [s.id]);
    if (busy || s.occupied) throw new UserError(`Spot ${s.code} is in use, so it cannot be removed yet.`);
    await q("update spots set active = false where id = $1", [s.id]);
  }
  for (const w of want)
    await q("insert into spots (lot_id, code, ord) values ($1,$2,$3) on conflict (lot_id, code) do update set active = true", [lotId, w.code, w.ord]);
}

export { showPlate };
