import assert from "node:assert/strict";
import { after, test } from "node:test";
process.env.LOCAL_DB = "memory://";
process.env.DEMO_MODE = "0";
// Set TEST_DATABASE_URL to an empty Postgres database to run the same tests there.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
import { charge, due } from "../lib/billing";
import { close, q, tx } from "../lib/db";
import * as P from "../lib/parking";
import { cleanPlate, looksValid, showPlate } from "../lib/plate";
import { resetDemo } from "../lib/seed";

const rate = { rate_paise: 4000, day_cap_paise: 30000, grace_min: 10 };
const t0 = new Date("2026-01-01T04:30:00Z");
const at = (m: number) => new Date(t0.getTime() + m * 60_000);

test("billing: grace, started hours, daily cap", () => {
  assert.equal(charge(rate, t0, at(10)), 0);
  assert.equal(charge(rate, t0, at(11)), 4000);
  assert.equal(charge(rate, t0, at(60)), 4000);
  assert.equal(charge(rate, t0, at(61)), 8000);
  assert.equal(charge(rate, t0, at(600)), 30000);
  assert.equal(charge(rate, t0, at(24 * 60)), 30000);
  assert.equal(charge(rate, t0, at(25 * 60)), 34000);
  assert.equal(charge({ ...rate, day_cap_paise: null }, t0, at(600)), 40000);
});
test("billing: a pass covers only its own dates", () => {
  assert.equal(charge(rate, t0, at(300), [{ starts_at: at(-9999), ends_at: at(9999) }]), 0);
  assert.equal(charge(rate, t0, at(300), [{ starts_at: at(-9999), ends_at: at(180) }]), 8000);
});
test("billing: paid cars get an exit window, then owe the difference", () => {
  assert.equal(due(8000, 4000, at(15), at(14)), 0);
  assert.equal(due(8000, 4000, at(15), at(16)), 4000);
});
test("plates", () => {
  assert.equal(cleanPlate(" ka-01 ab 1234 "), "KA01AB1234");
  for (const p of ["KA01AB1234", "DL8CAF5030", "22BH1234AA"]) assert.ok(looksValid(p), p);
  for (const p of ["KA0CD5512", "KA01AB123", "", "GJ10KB878"]) assert.ok(!looksValid(p), p);
  assert.equal(showPlate("KA01AB1234"), "KA 01 AB 1234");
  assert.equal(showPlate("DL8CAF5030"), "DL 8C AF 5030");
});
after(close);

async function makeLot(spots: number) {
  const [l] = await q("insert into lots (name,address,city,lat,lng,rate_paise,sim_now) values ('T','a','c',0,0,4000,$1) returning id", [t0]);
  await tx((q) => P.setSpotCount(q, l.id, spots));
  return l.id as number;
}
const go = (lotId: number, kind: "entry" | "exit", plate: string, m: number, confidence = 0.95) =>
  tx((q) => P.gate(q, { lotId, kind, plate, confidence, source: "simulated", at: at(m) }));

test("walk-in: enter, blocked unpaid, pay, leave", async () => {
  const lot = await makeLot(2);
  assert.equal((await go(lot, "entry", "MH12DE1433", 0)).spot, "A1");
  assert.equal((await go(lot, "entry", "MH12DE1433", 1)).result, "repeat");
  const stop = await go(lot, "exit", "MH12DE1433", 102);
  assert.deepEqual([stop.result, stop.due, stop.open], ["unpaid", 8000, false]);
  const { parking, amount } = await P.parkingDue(q, "mh 12 de 1433", lot);
  const pay = await P.newPayment(q, { kind: "parking", parkingId: parking.id, amount });
  await tx((q) => P.settle(q, pay, "test", null));
  await tx((q) => P.settle(q, pay, "test", null));
  const [done] = await q("select * from parkings where id = $1", [parking.id]);
  assert.deepEqual([done.status, done.paid_paise], ["done", 8000]);
});
test("paying early gives 15 minutes; staying longer costs more", async () => {
  const lot = await makeLot(2);
  await go(lot, "entry", "MH12DE1434", 0);
  await go(lot, "entry", "MH12DE1435", 50);
  const { parking, amount } = await P.parkingDue(q, "MH12DE1434", lot);
  assert.equal(amount, 4000);
  await tx(async (q) => P.settle(q, await P.newPayment(q, { kind: "parking", parkingId: parking.id, amount }), "test", null));
  assert.equal((await go(lot, "exit", "MH12DE1434", 80)).due, 4000);
  assert.equal((await go(lot, "exit", "MH12DE1435", 55)).result, "left");
});
test("full lot turns walk-ins away but keeps held spots", async () => {
  const lot = await makeLot(1);
  const [u] = await q("insert into users (username,name,email,pass_hash) values ('u','U','u@x','x') returning id");
  const [v] = await q("insert into vehicles (user_id,plate,verified) values ($1,'KA01AA0001',true) returning id", [u.id]);
  await tx((q) => P.reserve(q, u.id, v.id, lot));
  await assert.rejects(tx((q) => P.reserve(q, u.id, v.id, lot)), /already has a spot/);
  assert.equal((await go(lot, "entry", "MH12DE0001", 1)).result, "full");
  assert.equal((await go(lot, "entry", "KA01AA0001", 2)).spot, "A1");
  assert.equal((await go(lot, "exit", "KA01AA0001", 5)).result, "left");
  await tx((q) => P.reserve(q, u.id, v.id, lot));
  assert.equal((await go(lot, "entry", "MH12DE0001", 36)).spot, "A1", "hold expired after 30 minutes");
});
test("two cars at once never share a spot", async () => {
  const lot = await makeLot(3);
  const r = await Promise.all(["KA01AA0010", "KA01AA0011", "KA01AA0012", "KA01AA0013"].map((p) => go(lot, "entry", p, 1)));
  assert.deepEqual(r.map((x) => x.spot ?? x.result).sort(), ["A1", "A2", "A3", "full"]);
});
test("unclear plate goes to staff, who fix it at the original time", async () => {
  const lot = await makeLot(2);
  const r = await go(lot, "entry", "KA0CD5512", 0);
  assert.deepEqual([r.result, r.open], ["unclear", false]);
  assert.equal((await go(lot, "entry", "KA01CD5512", 1, 0.5)).result, "unclear");
  assert.equal((await tx((q) => P.fixPlate(q, r.id, "KA 01 CD 5512"))).result, "entered");
  await assert.rejects(tx((q) => P.dismiss(q, r.id)), /already dealt/);
});
test("missed entry: lost ticket fee, or an agreed number of hours", async () => {
  const lot = await makeLot(2);
  const a = await go(lot, "exit", "KA01CD0001", 300);
  assert.equal(a.result, "no_entry");
  await tx((q) => P.missedEntry(q, a.id, null));
  assert.equal((await q("select paid_paise from parkings where plate = 'KA01CD0001'"))[0].paid_paise, 20000);
  const b = await go(lot, "exit", "KA01CD0002", 301);
  await tx((q) => P.missedEntry(q, b.id, 3));
  assert.equal((await P.parkingDue(q, "KA01CD0002", lot)).amount, 12000);
});
test("overhead camera: spot turns taken, and a car in another spot is followed", async () => {
  const lot = await makeLot(3);
  await go(lot, "entry", "KA01EE0001", 0);
  await tx((q) => P.reportSpots(q, lot, [{ code: "A3", occupied: true }]));
  const [l] = await q("select * from lots where id = $1", [lot]);
  assert.deepEqual((await P.lotSpots(q, l)).map((s) => s.state), ["Free", "Free", "Taken"]);
});
test("spots: adding works, removing one in use does not", async () => {
  const lot = await makeLot(2);
  await go(lot, "entry", "KA01FF0001", 0);
  await go(lot, "entry", "KA01FF0002", 0);
  await assert.rejects(tx((q) => P.setSpotCount(q, lot, 1)), /A2 is in use/);
  await tx((q) => P.setSpotCount(q, lot, 12));
  assert.equal((await q("select 1 from spots where lot_id = $1 and active", [lot])).length, 12);
});
test("same event sent twice counts once", async () => {
  const lot = await makeLot(2);
  const e = { id: "evt-1", lotId: lot, kind: "entry" as const, plate: "KA01GG0001", source: "camera" as const, at: at(1) };
  assert.equal((await tx((q) => P.gate(q, e))).result, (await tx((q) => P.gate(q, e))).result);
  assert.equal((await q("select 1 from parkings where plate = 'KA01GG0001'")).length, 1);
});
test("passes extend each other and sample data loads", async () => {
  await tx(resetDemo);
  const [v] = await q("select id from vehicles where plate = 'KA05MN4821'");
  await tx(async (q) => P.settle(q, await P.newPayment(q, { kind: "pass", vehicleId: v.id, amount: 150000 }), "test", null));
  const [p] = await q("select max(ends_at) > now() + interval '50 days' as ok from passes where vehicle_id = $1", [v.id]);
  assert.ok(p.ok);
  assert.equal((await P.lotsWithSpace(q)).find((l) => l.name === "Market Lot")!.free, 0);
});

test("the bill stands still at the exit, but not for a car that goes back to park", async () => {
  const lot = await makeLot(2);
  await go(lot, "entry", "KA01HH0001", 0);
  assert.equal((await go(lot, "exit", "KA01HH0001", 59)).due, 4000);
  await go(lot, "entry", "KA01HH0002", 65); // time passes
  assert.equal((await P.parkingDue(q, "KA01HH0001", lot)).amount, 4000);
  assert.equal((await go(lot, "exit", "KA01HH0001", 66)).due, 4000);
  await go(lot, "exit", "KA01HH0002", 130);
  const { parking, amount } = await P.parkingDue(q, "KA01HH0001", lot);
  assert.equal(amount, 12000);
  await tx(async (q) => P.settle(q, await P.newPayment(q, { kind: "parking", parkingId: parking.id, amount }), "test", null));
  assert.equal((await q("select status from parkings where id = $1", [parking.id]))[0].status, "active", "paid, but not at the barrier");
  assert.equal((await go(lot, "exit", "KA01HH0001", 135)).result, "left");
});
