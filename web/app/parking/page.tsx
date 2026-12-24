import { cancelAction } from "@/app/actions";
import { Form, Pay, Refresh } from "@/components/client";
import { Phone, Plate } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { HOUR, rupees } from "@/lib/billing";
import { q } from "@/lib/db";
import { bill, lotNow } from "@/lib/parking";
import { showPlate } from "@/lib/plate";
import { clock, day, span } from "@/lib/time";

export default async function MyParking() {
  const u = await requireUser();
  const all = await q(
    `select p.*, l.name as lot, l.address, l.sim_now, s.code from parkings p join lots l on l.id = p.lot_id left join spots s on s.id = p.spot_id
     where p.user_id = $1 order by p.id desc limit 40`, [u.id]);
  const live = all.filter((p) => p.status === "active" || (p.status === "reserved" && p.hold_until > lotNow(p)));
  const past = all.filter((p) => p.status === "done");
  const bills = new Map(await Promise.all(all.map(async (p) => [p.id, await bill(q, p, lotNow(p))] as const)));
  return (
    <Phone tab="/parking"><Refresh />
      {!live.length && <><h1>No car parked right now</h1><p className="muted">Hold a spot, or just drive in. The gate reads your plate.</p><a className="btn main" href="/park">Find parking</a></>}
      {live.map((p, i) => {
        const now = lotNow(p), b = bills.get(p.id)!, inside = p.status === "active", paid = inside && p.exit_by > now;
        const next = inside && new Date(+p.entered_at + Math.ceil(Math.max(1, +now - +p.entered_at) / HOUR) * HOUR);
        return <section key={p.id} className="stack">
          <div className="spot-sign stack" style={i ? { marginTop: 0 } : undefined}><div className="between"><b>{p.lot}</b><Plate p={p.plate} /></div>
            <div className="between" style={{ alignItems: "flex-end" }}><div><p>Your spot</p><h1>{p.code ?? "Ask staff"}</h1></div>
              <div className="right"><p>{inside ? "Parked for" : "Held until"}</p><span className="big">{inside ? span(p.entered_at, now) : clock(p.hold_until)}</span></div></div></div>
          {inside ? <>
            <div className="rows"><div><span>Entered</span><span>{clock(p.entered_at)}</span></div><div><span>Rate</span><span>{rupees(p.rate_paise)} per started hour</span></div>
              {b.total > 0 && !paid && next && <div><span>Next charge</span><span>{clock(next)}</span></div>}
              {p.paid_paise > 0 && <div><span>Paid</span><span>{rupees(p.paid_paise)}</span></div>}</div>
            {paid ? <p className="ok">Paid. Please leave by {clock(p.exit_by)}.</p> : <>
              <div className="between"><b>Due now</b><span className="big">{rupees(b.due)}</span></div>
              {b.due > 0 ? <><p className="muted">Pay when you are ready to go. You then have 15 minutes to reach the exit. You can also pay the guard in cash.</p>
                <Pay what={{ kind: "parking", plate: p.plate, lot: p.lot_id }} label={`Pay ${rupees(b.due)} and leave`} /></>
                : <p className="muted">{+now - +p.entered_at <= p.grace_min * 60000 ? `The first ${p.grace_min} minutes are free.` : "Nothing to pay. You can drive out."}</p>}</>}
          </> : <><p>{p.address}. Drive to the gate and it will read your plate.</p>
            <Form action={cancelAction} sure="Give up this spot?"><input type="hidden" name="id" value={p.id} /><button>Cancel this hold</button></Form></>}
        </section>;
      })}
      {past.length > 0 && <section><h2>Past visits</h2><div className="rows">{past.map((p) => <div key={p.id}><span><b>{p.lot}</b><br /><span className="muted">{day(p.entered_at)}, {span(p.entered_at, p.exited_at)}, {showPlate(p.plate)}</span></span><b>{rupees(p.paid_paise)}</b></div>)}</div></section>}
    </Phone>
  );
}
