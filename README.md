# LotBuddy

A parking system that works by number plate. Drivers find the nearest lot with space, hold a spot and pay from their phone. Walk-ins need no account: the plate is their ticket.

| Folder | What it is | Status |
|---|---|---|
| `web/` | Next.js app: driver, walk-in and admin screens, billing, camera API | Working |
| `legacy-flask/` | The first version, built with Flask | Kept for reference |

Planned next: a 3D parking simulator, then a Python service that reads plates and spots with YOLO.

## Run it

Needs Node.js 20.9 or newer.

```
cd web
npm install
npm run dev
```

Open http://localhost:3000 and choose **Open as a driver** or **Open as the admin**. With no settings, it runs in demo mode: sample data, pretend payments and a local database in `web/.data`. Delete that folder to start fresh.

Run the tests with `npm test`.

## How a visit works

1. **Entry:** a plate reading arrives. The nearest free spot is assigned and the timer starts.
2. **Bill:** charged per started hour, with free first minutes and an optional daily maximum. A monthly pass covers one car.
3. **Pay first:** the driver pays in the app, on the pay-by-plate page, or in cash. They then have 15 minutes to leave.
4. **Exit:** the barrier opens only when nothing is due.

Unclear plates, missed entries and unpaid cars go to staff, so nobody is billed on a bad reading.

## Camera API

Cameras send readings with the header `Authorization: Bearer <GATE_KEY>`. A signed-in admin can also send them, and those are recorded as simulated.

```
POST /api/gate   { "lotId": 1, "kind": "entry", "plate": "KA01AB1234", "confidence": 0.97, "id": "unique-id" }
POST /api/spots  { "lotId": 1, "spots": [{ "code": "A1", "occupied": true }] }
```

Readings under 80% confidence, or that do not fit an Indian plate format, go to staff.

## Put it online

Copy `web/.env.example` to `web/.env` for the full list of settings.

- `DATABASE_URL` is required, because hosts like Vercel do not keep local files.
- For a public demo, set `DEMO_MODE=1`. Anyone can then open the demo admin, so never use it with real data.
- For real use, leave demo mode off, set `SETUP_TOKEN`, and create the first admin at `/setup`.
- For Razorpay, use the `rzp_test_` keys, and point a `payment.captured` webhook at `/api/razorpay`.

## Not built yet

Password reset, automatic pass renewal, refunds, and control of a physical barrier.
