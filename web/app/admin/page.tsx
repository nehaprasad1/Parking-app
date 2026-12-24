import { approveCar, cashAction, resetAction, reviewAction, staffGate } from "@/app/actions";
import { Form } from "@/components/client";
import { Admin, Plate } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { rupees } from "@/lib/billing";
import { demoMode, q, tx } from "@/lib/db";
import { bill, lotNow, lotSpots } from "@/lib/parking";
import { clock } from "@/lib/time";

export default async function Live({ searchParams }: { searchParams: Promise<{ lot?: string }> }) {
  await requireAdmin();
  const wanted = Number((await searchParams).lot);
  const lots = await q("select * from lots where active order by id");
  const lot = lots.find((l) => l.id === wanted) ?? lots[0];
  if (!lot) return <Admin tab="/admin"><div className="split"><section className="stack"><h1>No parking lots yet</h1><p><a href="/admin/lots">Add your first lot</a></p></section></div></Admin>;
  const now = lotNow(lot);
  const spots = await tx((q) => lotSpots(q, lot));
  const count = (s: string) => spots.filter((x) => x.state === s).length;
  const inside = await q(
    `select p.*, s.code, exists (select 1 from passes x where x.vehicle_id = p.vehicle_id and x.starts_at <= $2 and x.ends_at > $2) as pass
     from parkings p left join spots s on s.id = p.spot_id where p.lot_id = $1 and p.status = 'active' order by p.waiting_at is null, p.entered_at desc`, [lot.id, now]);
  const bills = await Promise.all(inside.map((p) => bill(q, p, now)));
  const [{ sum }] = await q(
    `select coalesce(sum(y.amount_paise), 0)::int as sum from payments y join parkings p on p.id = y.parking_id
     where p.lot_id = $1 and y.status = 'paid' and (y.paid_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date`, [lot.id]);
  const review = await q("select * from events where lot_id = $1 and review order by at limit 20", [lot.id]);
  const cars = await q("select v.id, v.plate, u.name from vehicles v join users u on u.id = v.user_id where not v.verified order by v.id limit 20");
  const recent = await q("select * from events where lot_id = $1 order by at desc limit 6", [lot.id]);
  const waiting = inside.map((p, i) => ({ p, due: bills[i].due })).filter((x) => x.p.waiting_at);
  return (
    <Admin tab="/admin"><div className="split">
      <section className="stack">
        {lots.length > 1 && <nav className="wrap" aria-label="Choose a lot">{lots.map((l) => <a key={l.id} href={`/admin?lot=${l.id}`} className="btn" aria-current={l.id === lot.id ? "true" : undefined} style={l.id === lot.id ? { background: "var(--ink)", color: "#fff" } : undefined}>{l.name}</a>)}</nav>}
        <div className="between"><div><h1>{lot.name}</h1><p className="muted">{clock(now)}{lot.sim_now && " on the simulator clock"}. {rupees(lot.rate_paise)} per hour.</p></div>
          <div className="stats"><div><b>{count("Free")}</b>free</div><div><b>{count("Taken")}</b>taken</div><div><b>{count("Held")}</b>held</div><div><b>{rupees(sum)}</b>paid today</div></div></div>
        <div className="scroll"><div className="spots">{spots.map((s) => <div key={s.code} className={`spot ${s.state}`}><b>{s.code}</b>{s.state}</div>)}</div></div>
        <h2>Inside now ({inside.length})</h2>
        <div className="scroll"><table><thead><tr><th scope="col">Plate</th><th scope="col">Spot</th><th scope="col">Entered</th><th scope="col">Type</th><th scope="col">Due now</th></tr></thead>
          <tbody>{inside.map((p, i) => <tr key={p.id}><th scope="row"><Plate p={p.plate} /></th><td>{p.code ?? "None"}</td><td>{clock(p.entered_at)}</td><td>{p.pass ? "Pass" : p.user_id ? "App" : "Walk-in"}</td><td><b>{rupees(bills[i].due)}</b></td></tr>)}</tbody></table></div>
      </section>
      <aside className="stack">
        <h2>Gate, by hand</h2>
        <Form action={staffGate}><input type="hidden" name="lot" value={lot.id} />
          <label>Plate or token<input name="plate" autoComplete="off" required style={{ textTransform: "uppercase" }} /></label>
          <div className="wrap"><button name="kind" value="entry">Car in</button><button name="kind" value="exit">Car out</button></div></Form>
        <div><h2>Needs a person</h2>
          {!waiting.length && !review.length && !cars.length && <p className="muted">Nothing right now.</p>}
          {waiting.map(({ p, due }) => <div key={`w${p.id}`} className="task stack tight"><b>Unpaid at the exit</b><div><Plate p={p.plate} /></div>
            <Form action={cashAction}><input type="hidden" name="id" value={p.id} /><button>Take {rupees(due)} cash and open</button></Form></div>)}
          {review.map((e) => <div key={e.id} className="task stack tight"><b>{e.result === "unclear" ? "Check a plate" : e.result === "no_entry" ? "Entry was missed" : "Already inside"}</b>
            <span>{e.message}</span><span className="muted">Read as &ldquo;{e.plate || "nothing"}&rdquo; at {clock(e.at)}</span>
            {e.result === "unclear" && <Form action={reviewAction}><input type="hidden" name="event" value={e.id} /><input name="plate" defaultValue={e.plate} aria-label="Correct plate" /><div className="wrap"><button name="do" value="fix">Save plate</button></div></Form>}
            {e.result === "no_entry" && <Form action={reviewAction}><input type="hidden" name="event" value={e.id} /><label>Hours parked<input name="hours" type="number" min="0.5" step="0.5" defaultValue="1" /></label>
              <div className="wrap"><button name="do" value="hours">Bill these hours</button><button name="do" value="fee">Take {rupees(lot.lost_fee_paise)} fee</button></div></Form>}
            <Form action={reviewAction}><input type="hidden" name="event" value={e.id} /><button name="do" value="dismiss">Ignore</button></Form></div>)}
          {cars.map((c) => <div key={`c${c.id}`} className="task stack tight"><b>Approve a car</b><span>{c.name} added</span><div><Plate p={c.plate} /></div>
            <Form action={approveCar}><input type="hidden" name="id" value={c.id} /><div className="wrap"><button name="do" value="approve">Approve</button><button name="do" value="reject">Reject</button></div></Form></div>)}
        </div>
        <div><h2>Latest at the gates</h2><div className="rows">{recent.map((e) => <div key={e.id}><span><b>{e.plate || "No plate"}</b> {e.kind}<br /><span className="muted">{e.message}</span></span><span className="muted" style={{ whiteSpace: "nowrap" }}>{clock(e.at)}</span></div>)}</div></div>
        <a href={`/pay?lot=${lot.id}`}>Pay-by-plate page for this lot</a>
        {demoMode() && <form action={resetAction}><button>Reset demo data</button></form>}
      </aside>
    </div></Admin>
  );
}
