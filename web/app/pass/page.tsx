import { Pay } from "@/components/client";
import { Phone, Plate } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { rupees } from "@/lib/billing";
import { q } from "@/lib/db";
import { day } from "@/lib/time";

export default async function Pass() {
  const u = await requireUser();
  const cars = await q("select v.id, v.plate, (select max(ends_at) from passes where vehicle_id = v.id and ends_at > now()) as ends from vehicles v where user_id = $1 and verified order by id", [u.id]);
  const price = Number((await q("select value from settings where key = 'pass_price_paise'"))[0].value);
  return (
    <Phone tab="/pass"><h1>Monthly pass</h1>
      <p className="muted">{rupees(price)} for 30 days. Park at any LotBuddy lot without paying each time. One pass covers one car.</p>
      {!cars.length && <p><a href="/cars">Add your car</a> first. Staff will approve it.</p>}
      {cars.map((c) => <section key={c.id} className="stack">
        {c.ends ? <div className="pass-card stack"><div className="between"><h2>LotBuddy Pass</h2><span className="chip">Active</span></div><div><Plate p={c.plate} /></div>
          <div className="between"><span>All lots</span><span>Until {day(c.ends)}</span></div></div> : <div><Plate p={c.plate} /></div>}
        <Pay key={String(c.ends)} what={{ kind: "pass", vehicle: c.id }} label={c.ends ? "Renew for 30 days" : `Get a pass for ${rupees(price)}`} />
      </section>)}
    </Phone>
  );
}
