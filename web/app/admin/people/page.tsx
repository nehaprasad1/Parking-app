import { Admin, Plate } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { q } from "@/lib/db";
import { day } from "@/lib/time";

export default async function People() {
  await requireAdmin();
  const people = await q("select id, name, username, email, created_at from users where not is_admin order by id desc limit 200");
  const cars = await q("select v.user_id, v.plate, v.verified, (select max(ends_at) from passes where vehicle_id = v.id and ends_at > now()) as ends from vehicles v order by v.id");
  return <Admin tab="/admin/people"><div className="split"><section className="stack"><h1>People</h1><div className="scroll"><table>
    <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Joined</th><th scope="col">Cars</th></tr></thead>
    <tbody>{people.map((p) => <tr key={p.id}><th scope="row">{p.name}<br /><span className="muted" style={{ fontWeight: 400 }}>{p.username}</span></th><td>{p.email}</td><td>{day(p.created_at)}</td>
      <td><div className="stack tight">{cars.filter((c) => c.user_id === p.id).map((c) => <span key={c.plate}><Plate p={c.plate} /> <span className="muted">{!c.verified ? "Not approved" : c.ends ? `Pass until ${day(c.ends)}` : ""}</span></span>)}</div></td></tr>)}</tbody></table></div></section></div></Admin>;
}
