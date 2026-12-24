"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createUser, currentUser, endSession, limit, logIn, requireAdmin, requireUser, startSession, visitorIp } from "@/lib/auth";
import { rupees } from "@/lib/billing";
import { demoMode, q, tx, UserError } from "@/lib/db";
import * as P from "@/lib/parking";
import { cleanPlate, looksValid } from "@/lib/plate";
import { createOrder, razorpayOn, signatureOk } from "@/lib/razorpay";
import { DEMO, resetDemo } from "@/lib/seed";

export type State = { error?: string; ok?: string } | null;
async function run(fn: () => Promise<string | void>): Promise<State> {
  try {
    const ok = await fn();
    revalidatePath("/", "layout");
    return ok ? { ok } : null;
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}
const text = (f: FormData, k: string, max = 120) => {
  const v = String(f.get(k) ?? "").trim();
  if (!v) throw new UserError("Fill in every field.");
  if (v.length > max) throw new UserError("That is too long.");
  return v;
};
const num = (f: FormData, k: string, min: number, max: number) => {
  const v = Number(f.get(k));
  if (f.get(k) === "" || !Number.isFinite(v) || v < min || v > max) throw new UserError(`Enter a number from ${min} to ${max}.`);
  return v;
};
const id = (f: FormData, k = "id") => {
  const v = Number(f.get(k));
  if (!Number.isInteger(v) || v < 1) throw new UserError("Choose an option first.");
  return v;
};

// ---- Accounts
export async function loginAction(_: State, f: FormData) {
  return run(async () => {
    await logIn(text(f, "username"), text(f, "password", 200));
    redirect("/");
  });
}
export async function registerAction(_: State, f: FormData) {
  return run(async () => {
    await limit(`register:${await visitorIp()}`, 10);
    await startSession(await createUser({ username: text(f, "username"), name: text(f, "name"), email: text(f, "email"), password: text(f, "password", 200) }));
    redirect("/cars");
  });
}
export async function setupAction(_: State, f: FormData) {
  return run(async () => {
    await limit("setup", 10);
    if (!process.env.SETUP_TOKEN || text(f, "token", 200) !== process.env.SETUP_TOKEN) throw new UserError("Wrong setup token.");
    if ((await q("select 1 from users where is_admin")).length) throw new UserError("An admin already exists. Log in instead.");
    await startSession(await createUser({ username: text(f, "username"), name: text(f, "name"), email: text(f, "email"), password: text(f, "password", 200) }, true));
    redirect("/admin/lots");
  });
}
export async function demoLogin(f: FormData) {
  if (!demoMode()) redirect("/login");
  const [u] = await q("select id from users where username = $1", [f.get("who") === "admin" ? DEMO.admin : DEMO.driver]);
  if (u) await startSession(u.id);
  redirect("/");
}
export async function logoutAction() {
  await endSession();
  redirect("/login");
}

// ---- Driver
export async function reserveAction(_: State, f: FormData) {
  return run(async () => {
    const u = await requireUser();
    await tx((q) => P.reserve(q, u.id, id(f, "vehicle"), id(f, "lot")));
    redirect("/parking");
  });
}
export async function cancelAction(_: State, f: FormData) {
  return run(async () => {
    const u = await requireUser();
    await q("update parkings set status = 'cancelled' where id = $1 and user_id = $2 and status = 'reserved'", [id(f), u.id]);
  });
}
export async function addCar(_: State, f: FormData) {
  return run(async () => {
    const u = await requireUser();
    const plate = cleanPlate(text(f, "plate", 20));
    if (!looksValid(plate)) throw new UserError("That does not look like an Indian number plate. Example: KA 01 AB 1234.");
    const [{ n }] = await q("select count(*)::int as n from vehicles where user_id = $1", [u.id]);
    if (n >= 10) throw new UserError("You can add up to 10 cars.");
    const [v] = await q("insert into vehicles (user_id, plate) values ($1,$2) on conflict do nothing returning id", [u.id, plate]);
    if (!v) throw new UserError("You already added this car.");
    return "Car added. Staff will approve it before you can book with it.";
  });
}
export async function removeCar(_: State, f: FormData) {
  return run(async () => {
    const u = await requireUser();
    const v = id(f);
    if ((await q("select 1 from parkings where vehicle_id = $1 and status in ('reserved','active')", [v])).length)
      throw new UserError("This car is parked or has a spot held.");
    if ((await q("select 1 from passes where vehicle_id = $1 and ends_at > now()", [v])).length)
      throw new UserError("This car has an active pass.");
    await q("delete from vehicles where id = $1 and user_id = $2", [v, u.id]);
  });
}

// ---- Paying
export type Due = { error?: string; amount?: number; plate?: string; lot?: number } | null;
export async function findDue(_: Due, f: FormData): Promise<Due> {
  try {
    await limit(`pay:${await visitorIp()}`, 30);
    const lot = id(f, "lot");
    const plate = cleanPlate(text(f, "plate", 20));
    // Only the amount goes back. Anyone can type any plate, so no times or history.
    return { amount: (await P.parkingDue(q, plate, lot)).amount, plate, lot };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}
export type Start = { error: string } | { id: string; amount: number; order: string | null; key: string | null };
export type What = { kind: "parking"; plate: string; lot: number } | { kind: "pass"; vehicle: number };

export async function startPayment(what: What): Promise<Start> {
  try {
    let pay: { id: string; amount: number };
    if (what.kind === "pass") {
      const u = await requireUser();
      const [v] = await q("select id from vehicles where id = $1 and user_id = $2 and verified", [Number(what.vehicle), u.id]);
      if (!v) throw new UserError("Staff still need to approve this car.");
      const [s] = await q("select value from settings where key = 'pass_price_paise'");
      pay = { amount: Number(s.value), id: await P.newPayment(q, { kind: "pass", vehicleId: v.id, amount: Number(s.value) }) };
    } else {
      await limit(`start:${await visitorIp()}`, 30);
      const { parking, amount } = await P.parkingDue(q, String(what.plate), Number(what.lot));
      if (!amount) throw new UserError("Nothing to pay. You can drive out.");
      pay = { amount, id: await P.newPayment(q, { kind: "parking", parkingId: parking.id, amount }) };
    }
    if (!razorpayOn()) {
      if (demoMode()) return { ...pay, order: null, key: null };
      throw new UserError("Online payment is not set up. Please pay the guard.");
    }
    const order = await createOrder(pay.amount, pay.id);
    await q("update payments set order_id = $2 where id = $1", [pay.id, order]);
    return { ...pay, order, key: process.env.RAZORPAY_KEY_ID! };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}
export async function confirmPayment(paymentId: string, proof: { payment: string; signature: string } | null): Promise<State> {
  return run(async () => {
    const [pay] = await q("select id, order_id, amount_paise from payments where id = $1", [String(paymentId)]);
    if (!pay) throw new UserError("Payment not found.");
    if (razorpayOn()) {
      if (!proof || !pay.order_id || !signatureOk(`${pay.order_id}|${proof.payment}`, String(proof.signature), process.env.RAZORPAY_KEY_SECRET))
        throw new UserError("We could not confirm that payment. If money left your account, show the guard.");
      await tx((q) => P.settle(q, pay.id, "razorpay", proof.payment));
    } else if (demoMode()) await tx((q) => P.settle(q, pay.id, "demo", null));
    else throw new UserError("Online payment is not set up.");
    return `${rupees(pay.amount_paise)} paid.`;
  });
}

// ---- Admin
export async function staffGate(_: State, f: FormData) {
  return run(async () => {
    await requireAdmin();
    const kind = f.get("kind") === "exit" ? "exit" : "entry";
    const r = await tx((q) => P.gate(q, { lotId: id(f, "lot"), kind, plate: text(f, "plate", 20), source: "staff" }));
    if (!r.open) throw new UserError(r.due ? `${rupees(r.due)} due. ${r.message}` : r.message);
    return `Open the barrier. ${r.message}`;
  });
}
export async function cashAction(_: State, f: FormData) {
  return run(async () => {
    await requireAdmin();
    await tx((q) => P.takeCash(q, id(f)));
  });
}
export async function reviewAction(_: State, f: FormData) {
  return run(async () => {
    await requireAdmin();
    const event = text(f, "event");
    const what = f.get("do");
    if (what === "dismiss") return tx((q) => P.dismiss(q, event));
    if (what === "fee") return tx((q) => P.missedEntry(q, event, null));
    if (what === "hours") return tx((q) => P.missedEntry(q, event, num(f, "hours", 0.5, 720)));
    const r = await tx((q) => P.fixPlate(q, event, text(f, "plate", 20)));
    return r.message;
  });
}
export async function approveCar(_: State, f: FormData) {
  return run(async () => {
    await requireAdmin();
    const v = id(f);
    if (f.get("do") === "reject") return void (await q("delete from vehicles where id = $1 and not verified", [v]));
    await tx(async (q) => {
      const [car] = await q("select * from vehicles where id = $1 for update", [v]);
      if (!car) throw new UserError("That request is gone.");
      if ((await q("select 1 from vehicles where plate = $1 and verified and id <> $2", [car.plate, v])).length)
        throw new UserError("Another account already owns this plate.");
      await q("update vehicles set verified = true where id = $1", [v]);
      await q("update parkings set user_id = $1, vehicle_id = $2 where plate = $3 and status = 'active'", [car.user_id, v, car.plate]);
    });
  });
}
export async function saveLot(_: State, f: FormData) {
  return run(async () => {
    await requireAdmin();
    const cap = String(f.get("cap") ?? "").trim();
    const v = [text(f, "name"), text(f, "address"), text(f, "city"), num(f, "lat", -90, 90), num(f, "lng", -180, 180),
      Math.round(num(f, "rate", 0, 10000) * 100), cap ? Math.round(num(f, "cap", 1, 100000) * 100) : null,
      Math.round(num(f, "grace", 0, 120)), Math.round(num(f, "lost", 0, 100000) * 100)];
    const spots = num(f, "spots", 1, 260);
    const lot = f.get("id") ? id(f) : null;
    await tx(async (q) => {
      const [l] = lot
        ? await q("update lots set name=$1,address=$2,city=$3,lat=$4,lng=$5,rate_paise=$6,day_cap_paise=$7,grace_min=$8,lost_fee_paise=$9 where id=$10 and active returning id", [...v, lot])
        : await q("insert into lots (name,address,city,lat,lng,rate_paise,day_cap_paise,grace_min,lost_fee_paise) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id", v);
      if (!l) throw new UserError("That lot was not found.");
      await P.setSpotCount(q, l.id, spots);
    });
    return lot ? "Saved. Cars already inside keep their old price." : "Lot added.";
  });
}
export async function closeLot(_: State, f: FormData) {
  return run(async () => {
    await requireAdmin();
    const lot = id(f);
    await tx(async (q) => {
      await q("select 1 from lots where id = $1 for update", [lot]);
      if ((await q("select 1 from parkings where lot_id = $1 and status in ('reserved','active')", [lot])).length)
        throw new UserError("Cars are still inside or on their way.");
      await q("update lots set active = false where id = $1", [lot]);
    });
    return "Lot closed. Its history is kept.";
  });
}
export async function savePassPrice(_: State, f: FormData) {
  return run(async () => {
    await requireAdmin();
    await q("update settings set value = $1 where key = 'pass_price_paise'", [String(Math.round(num(f, "price", 1, 100000) * 100))]);
    return "Saved.";
  });
}
export async function resetAction() {
  const u = await currentUser();
  if (demoMode() && u?.is_admin) await tx(resetDemo);
  redirect("/login");
}
