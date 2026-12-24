import { addCar, removeCar } from "@/app/actions";
import { Form } from "@/components/client";
import { Phone, Plate } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { q } from "@/lib/db";

export default async function Cars() {
  const u = await requireUser();
  const cars = await q("select * from vehicles where user_id = $1 order by id", [u.id]);
  return (
    <Phone tab="/cars"><h1>Your cars</h1>
      <div className="rows">{cars.map((c) => <div key={c.id} className="between"><span className="stack tight"><Plate p={c.plate} /><span className="muted">{c.verified ? "Approved" : "Waiting for staff to approve"}</span></span>
        <Form action={removeCar} sure="Remove this car?"><input type="hidden" name="id" value={c.id} /><button>Remove</button></Form></div>)}</div>
      <Form action={addCar}><label>Number plate<input name="plate" className="plate-input" placeholder="KA 01 AB 1234" autoComplete="off" required /></label><button className="main">Add car</button></Form>
      <p className="muted">Staff check each car, so nobody can see visits for a car that is not theirs.</p>
    </Phone>
  );
}
