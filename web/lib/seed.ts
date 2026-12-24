import { hashPassword } from "./password";
import { gate, setSpotCount } from "./parking";
import type { Q } from "./db";

export const DEMO = { driver: "demo.driver", admin: "demo.admin" };

export async function seedIfEmpty(db: { q: Q; tx: <T>(fn: (q: Q) => Promise<T>) => Promise<T> }) {
  await db.tx(async (q) => {
    await q("lock table users in exclusive mode");
    if (!(await q("select 1 from users limit 1")).length) await seed(q);
  });
}

export async function resetDemo(q: Q) {
  await q("truncate users, logins, attempts, lots, spots, vehicles, passes, parkings, payments, events restart identity cascade");
  await seed(q);
}

/** Sample data. Names, plates and prices are made up. */
async function seed(q: Q) {
  // Random passwords: the demo accounts open from their buttons only.
  const user = async (username: string, name: string, admin = false) =>
    (await q("insert into users (username, name, email, pass_hash, is_admin) values ($1,$2,$3,$4,$5) returning id",
      [username, name, `${username}@example.com`, await hashPassword(crypto.randomUUID()), admin]))[0].id as number;
  const driver = await user(DEMO.driver, "Demo Driver");
  await user(DEMO.admin, "Demo Admin", true);
  const asha = await user("asha", "Asha R");
  const car = async (u: number, plate: string, ok: boolean) =>
    (await q("insert into vehicles (user_id, plate, verified) values ($1,$2,$3) returning id", [u, plate, ok]))[0].id as number;
  await car(driver, "KA01AB1234", true);
  const passCar = await car(driver, "KA05MN4821", true);
  await car(asha, "KA02JK7714", false);
  await q("insert into passes (vehicle_id, starts_at, ends_at) values ($1, now() - interval '9 days', now() + interval '21 days')", [passCar]);

  const lot = async (name: string, address: string, lat: number, lng: number, rate: number, cap: number, spots: number) => {
    const [l] = await q(
      "insert into lots (name, address, city, lat, lng, rate_paise, day_cap_paise) values ($1,$2,'Bengaluru',$3,$4,$5,$6) returning id",
      [name, address, lat, lng, rate, cap]);
    await setSpotCount(q, l.id, spots);
    return l.id as number;
  };
  const station = await lot("Station Road Lot", "Station Road", 12.9767, 77.5713, 4000, 30000, 40);
  const mall = await lot("City Mall Lot", "Residency Road", 12.9716, 77.6070, 5000, 40000, 30);
  const market = await lot("Market Lot", "Market Street", 12.9634, 77.5775, 3000, 20000, 10);

  const now = Date.now();
  let n = 0;
  const arrive = (lotId: number, minutesAgo: number, plate?: string) =>
    gate(q, { lotId, kind: "entry", source: "staff", at: new Date(now - minutesAgo * 60_000),
      plate: plate ?? `KA${String(3 + (n % 50)).padStart(2, "0")}${"ABCDEFGHJK"[n % 10]}${"MNPQRSTUVW"[(n * 7) % 10]}${1000 + ((n++ * 3571) % 9000)}` });
  await arrive(station, 430, "KA05MN4821");
  await arrive(station, 174, "MH12DE1433");
  await arrive(station, 6, "KA03HG9087");
  for (let i = 0; i < 19; i++) await arrive(station, 20 + i * 13);
  for (let i = 0; i < 11; i++) await arrive(mall, 15 + i * 21);
  for (let i = 0; i < 10; i++) await arrive(market, 25 + i * 17);
  // One car waiting at the exit, and one plate the camera could not read
  await arrive(station, 55, "DL8CAF5030");
  await gate(q, { lotId: station, kind: "exit", plate: "DL8CAF5030", source: "simulated" });
  await gate(q, { lotId: station, kind: "entry", plate: "KA0CD5512", confidence: 0.41, source: "simulated" });
}
