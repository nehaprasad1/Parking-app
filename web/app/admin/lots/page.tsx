import { closeLot, saveLot, savePassPrice } from "@/app/actions";
import { Form } from "@/components/client";
import { Admin } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { q, type Row } from "@/lib/db";

const Fields = ({ l }: { l?: Row }) => {
  const f = (name: string, label: string, value: unknown, extra: object = {}) =>
    <label key={name}>{label}<input name={name} defaultValue={value == null ? "" : String(value)} required {...extra} /></label>;
  const n = { type: "number", step: "any" };
  return <div className="fields">{l && <input type="hidden" name="id" value={l.id} />}
    {f("name", "Name", l?.name)}{f("address", "Address", l?.address)}{f("city", "City", l?.city)}
    {f("lat", "Latitude", l?.lat, n)}{f("lng", "Longitude", l?.lng, n)}
    {f("spots", "Number of spots", l?.spots, { type: "number", min: 1, max: 260 })}
    {f("rate", "₹ per hour", l && l.rate_paise / 100, n)}{f("cap", "Most per day ₹ (optional)", l?.day_cap_paise && l.day_cap_paise / 100, { ...n, required: false })}
    {f("grace", "Free minutes", l?.grace_min ?? 10, { type: "number", min: 0, max: 120 })}{f("lost", "Lost ticket fee ₹", (l?.lost_fee_paise ?? 20000) / 100, n)}</div>;
};
export default async function Lots() {
  await requireAdmin();
  const lots = await q("select l.*, (select count(*)::int from spots s where s.lot_id = l.id and s.active) as spots from lots l where active order by id");
  const price = Number((await q("select value from settings where key = 'pass_price_paise'"))[0].value) / 100;
  return <Admin tab="/admin/lots"><div className="split"><section className="stack" style={{ gap: 32 }}><h1>Lots and prices</h1>
    {lots.map((l) => <details key={l.id}><summary><h2 style={{ display: "inline" }}>{l.name}</h2> <span className="muted">{l.spots} spots, ₹{l.rate_paise / 100} per hour</span></summary>
      <div className="stack" style={{ paddingTop: 16 }}><Form action={saveLot}><Fields l={l} /><button style={{ alignSelf: "flex-start" }}>Save {l.name}</button></Form>
        <Form action={closeLot} sure={`Close ${l.name}?`}><input type="hidden" name="id" value={l.id} /><button style={{ alignSelf: "flex-start" }}>Close this lot</button></Form></div></details>)}
    <div className="stack"><h2>Add a lot</h2><Form action={saveLot}><Fields /><button style={{ alignSelf: "flex-start" }}>Add lot</button></Form></div>
  </section><aside className="stack"><h2>Monthly pass</h2><Form action={savePassPrice}><label>Price for 30 days ₹<input name="price" type="number" step="any" defaultValue={price} required /></label><button>Save price</button></Form></aside></div></Admin>;
}
