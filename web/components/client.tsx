"use client";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { confirmPayment, findDue, reserveAction, startPayment, type State, type What } from "@/app/actions";
import { rupees } from "@/lib/billing";
import { showPlate } from "@/lib/plate";

/** Pulls fresh data every few seconds while the page is visible and nobody is typing. */
export function Refresh() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden && !document.activeElement?.matches("input,select")) router.refresh();
    }, 4000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}

export function Form({ action, children, className = "stack", sure }: {
  action: (s: State, f: FormData) => Promise<State>; children: React.ReactNode; className?: string; sure?: string;
}) {
  const [state, run, busy] = useActionState(action, null);
  return (
    <form action={run} className={className} onSubmit={(e) => { if (sure && !confirm(sure)) e.preventDefault(); }}>
      <fieldset disabled={busy} style={{ display: "contents" }}>{children}</fieldset>
      {state?.error && <p className="error" role="alert">{state.error}</p>}
      {state?.ok && <p className="ok" role="status">{state.ok}</p>}
    </form>
  );
}

type RzpDone = { razorpay_payment_id: string; razorpay_signature: string };
declare global { interface Window { Razorpay?: new (o: object) => { open(): void } } }
const loadRazorpay = () => new Promise<void>((yes, no) => {
  if (window.Razorpay) return yes();
  const s = document.createElement("script");
  s.src = "https://checkout.razorpay.com/v1/checkout.js";
  s.onload = () => yes(); s.onerror = () => no(new Error("blocked"));
  document.head.append(s);
});

export function Pay({ what, label, done }: { what: What; label: string; done?: string }) {
  const [msg, setMsg] = useState<State>(null);
  const [demo, setDemo] = useState<{ id: string; amount: number } | null>(null);
  const [busy, go] = useTransition();
  const box = useRef<HTMLDialogElement>(null);
  const finish = (id: string, proof: Parameters<typeof confirmPayment>[1]) => go(async () => { box.current?.close(); setMsg(await confirmPayment(id, proof)); });
  const start = () => go(async () => {
    setMsg(null);
    const s = await startPayment(what);
    if ("error" in s) return setMsg(s);
    if (!s.order) { setDemo(s); box.current?.showModal(); return; }
    try { await loadRazorpay(); } catch { return setMsg({ error: "The payment page could not load. Check your connection." }); }
    new window.Razorpay!({ key: s.key, order_id: s.order, amount: s.amount, currency: "INR", name: "LotBuddy", theme: { color: "#1250b0" },
      handler: (r: RzpDone) => finish(s.id, { payment: r.razorpay_payment_id, signature: r.razorpay_signature }) }).open();
  });
  if (msg?.ok) return <p className="ok" role="status">{msg.ok} {done}</p>;
  return (
    <>
      <button className="main" onClick={start} disabled={busy}>{label}</button>
      {msg?.error && <p className="error" role="alert">{msg.error}</p>}
      <dialog ref={box} aria-label="Demo payment"><div className="stack">
        <h2>Demo payment</h2>
        <p>This is a demo, so no real money moves.</p>
        <button className="main" onClick={() => demo && finish(demo.id, null)}>Pretend to pay {demo && rupees(demo.amount)}</button>
        <button onClick={() => box.current?.close()}>Cancel</button>
      </div></dialog>
    </>
  );
}

export function PayByPlate({ lots, lot }: { lots: { id: number; name: string }[]; lot?: number }) {
  const [state, run, busy] = useActionState(findDue, null);
  return (
    <>
      <form action={run} className="stack">
        <label>Parking lot<select name="lot" defaultValue={lot}>{lots.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label>Number plate<input name="plate" className="plate-input" placeholder="KA 01 AB 1234" defaultValue={state?.plate ? showPlate(state.plate) : ""} required autoComplete="off" /></label>
        <button className={state?.amount ? "" : "main"} disabled={busy}>Check amount</button>
      </form>
      {state?.error && <p className="error" role="alert">{state.error}</p>}
      {state?.amount !== undefined && <>
        <div className="due between"><div><b>Amount due</b><p className="muted">{showPlate(state.plate!)}</p></div><span className="big">{rupees(state.amount)}</span></div>
        {state.amount > 0
          ? <Pay key={`${state.plate}-${state.amount}`} what={{ kind: "parking", plate: state.plate!, lot: state.lot! }} label={`Pay ${rupees(state.amount)}`} done="Leave within 15 minutes." />
          : <p className="ok">Nothing to pay. You can drive out.</p>}
      </>}
    </>
  );
}

type Lot = { id: number; name: string; address: string; city: string; lat: number; lng: number; rate: number; total: number; free: number };
const km = (a: { lat: number; lng: number }, b: Lot) => {
  const r = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const far = (k: number) => (k < 1 ? `${Math.round(k * 100) * 10} m` : `${k.toFixed(1)} km`);

/** Lots placed by real distance and direction from you. It is not a street map. */
function Plot({ me, lots, best }: { me: { lat: number; lng: number }; lots: Lot[]; best?: number }) {
  const c = Math.cos((me.lat * Math.PI) / 180);
  const pts = lots.map((l) => ({ l, x: (l.lng - me.lng) * c, y: me.lat - l.lat }));
  const m = Math.max(...pts.map((p) => Math.max(Math.abs(p.x) / 150, Math.abs(p.y) / 80)), 1e-9);
  return (
    <svg className="plot" viewBox="0 0 390 220" role="img" aria-label="Lots around you, by direction and distance">
      {pts.map(({ l, x, y }) => {
        const X = 195 + x / m, Y = 110 + y / m, on = l.id === best;
        return <g key={l.id}>{on && <path d={`M195 110L${X} ${Y}`} stroke="#1250b0" strokeWidth="5" strokeDasharray="2 10" strokeLinecap="round" />}
          <rect x={X - (on ? 22 : 16)} y={Y - (on ? 22 : 16)} width={on ? 44 : 32} height={on ? 44 : 32} rx="7" fill={on ? "#1250b0" : "#5b6772"} stroke="#fff" strokeWidth="2" />
          <text x={X} y={Y + (on ? 11 : 8)} textAnchor="middle" fill="#fff" fontFamily="var(--sign)" fontWeight="700" fontSize={on ? 32 : 22}>P</text></g>;
      })}
      <circle cx="195" cy="110" r="9" fill="#ffc72c" stroke="#1b2229" strokeWidth="3" />
    </svg>
  );
}

export function FindParking({ lots, cars }: { lots: Lot[]; cars: { id: number; plate: string }[] }) {
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const [place, setPlace] = useState<"asking" | "off" | "on" | "idle">("idle");
  const [pick, setPick] = useState<number | null>(null);
  const [car, setCar] = useState(cars[0]?.id);
  const locate = () => {
    if (!navigator.geolocation) return setPlace("off");
    setPlace("asking");
    navigator.geolocation.getCurrentPosition((p) => { setMe({ lat: p.coords.latitude, lng: p.coords.longitude }); setPick(null); setPlace("on"); }, () => setPlace("off"), { timeout: 10000 });
  };
  const list = me ? [...lots].sort((a, b) => km(me, a) - km(me, b)) : lots;
  const best = list.find((l) => l.id === pick && l.free) ?? list.find((l) => l.free);
  return (
    <>
      {me ? <Plot me={me} lots={lots} best={best?.id} />
        : <div className="stack tight"><button onClick={locate} disabled={place === "asking"}>{place === "asking" ? "Finding you..." : "Find the nearest lot to me"}</button>
          {place === "off" && <p className="error" role="alert">Location is off, so lots are listed by name. You can still pick one below.</p>}</div>}
      {best ? <>
        <div className="between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
          <div className="stack tight"><b style={{ color: "var(--blue)" }}>{me && best.id === list.find((l) => l.free)?.id ? "Nearest with space" : "Has space"}</b><h1>{best.name}</h1>
            <p className="muted">{me && `${far(km(me, best))} away in a straight line, `}{rupees(best.rate)} per hour</p>
            <a href={`https://www.google.com/maps/dir/?api=1&destination=${best.lat},${best.lng}`} target="_blank" rel="noreferrer">Directions</a></div>
          <div className="right"><span className="big" style={{ color: "var(--blue)" }}>{best.free}</span><p className="muted">of {best.total} free</p></div>
        </div>
        {cars.length ? <Form action={reserveAction}>
          <input type="hidden" name="lot" value={best.id} />
          <label>Parking with<select name="vehicle" value={car} onChange={(e) => setCar(Number(e.target.value))}>{cars.map((c) => <option key={c.id} value={c.id}>{showPlate(c.plate)}</option>)}</select></label>
          <button className="main">Hold a spot for 30 min</button>
        </Form> : <p>To hold a spot, <a href="/cars">add your car</a> and wait for staff to approve it. You can also just drive in.</p>}
      </> : <h1>Every lot is full right now</h1>}
      <div className="rows">{list.filter((l) => l.id !== best?.id).map((l) => (
        <div key={l.id} style={{ alignItems: "center" }}><span>{l.name}{me && `, ${far(km(me, l))}`}</span>
          {l.free ? <button onClick={() => setPick(l.id)}>{l.free} free</button> : <b className="muted">Full</b>}</div>))}</div>
    </>
  );
}
