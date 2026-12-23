# Calendar & Booking System Plan

## Goal
Add a dedicated booking/calendar experience as a separate top-level area in the app, backed by a separate DynamoDB table and API endpoints, with clear visual status colors and price estimates.

## UX recommendation: tab now, route-ready structure
- **Recommendation:** Start with a dedicated **Booking tab** in the current single-page shell for faster delivery.
- Build it as if it were a route (`/booking`) at the component level so it can be moved to a standalone page later with minimal refactor.
- Reasoning:
  - Lowest implementation risk right now.
  - Keeps user flow simple during MVP.
  - Preserves option to expand into a full page (filters, legend, monthly reports) without reworking data contracts.

## Calendar status model
Use three statuses on each day cell:
- `open` → **green** (opaque)
- `booked` → **red** (opaque)
- `blocked` → **yellow** (opaque)
- `timed` → **blue** for a date with one or more day rentals. Choosing this date shows occupied hours.

## Current guest pricing and flow
The first step asks for the booking type, dates or times and optional estimated kilometres for the whole rental. It checks whether every date is free and shows the cost and conditions. The second step collects the guest name and saves the booking. After saving, owners can update actual kilometres, payment status, payers, recipients, and notes. Owners can also record internal use or blocked dates separately.

### Day rentals

A day rental uses one calendar date and two local times, with pickup before return. Adjacent bookings can share a boundary. The rental costs CHF 10 plus CHF 0.50 per kilometre including diesel, with no cleaning fee or kilometre allowance. It adds zero nights to accounting.

### Diesel for overnight stays

The van has a full tank on pickup and must be returned full. The page estimates diesel for all kilometres, including those covered by the overnight allowance, at 13 L/100 km. It adds the estimate to the displayed trip budget only. The rental amount excludes diesel. A missing distance leaves the mileage and diesel amounts unknown. For both rental types it shows the minimum rental price and sets `km_pending` until the owner enters a distance. An explicit zero is a known distance.

### Overnight stays

- Nightly charge: **75 CHF/night in November–March; 100 CHF/night in April–October**
- Included distance: **200 km per rental day**
- Cleaning fee: **100 CHF flat, included by default**
- Extra distance: **0.50 CHF/km** above the included distance

Proposed formula:

`total = sum(rate_for_each_occupied_night) + cleaning_fee + max(0, estimated_total_km - rental_days * 200) * 0.50`

Where:
- `rental_days = return_date - pickup_date in days`; the return date is exclusive
- `cleaning_fee = 100` for a standard new guest booking
- `estimated_total_km >= 0`
- Each night from pick-up through the night before return uses the rate for its date. Stays crossing 1 November or 1 April include both rates.
- Existing fixed-price bookings keep their agreed rate until an owner explicitly applies the current seasonal prices.
- Older bookings without `included_km_per_day` retain the original all-kilometres pricing when edited.

## Backend design

### New DynamoDB table
Create a separate table for reservations (do not mix with trip/fuel ledger table):

**Table name**: `van-bookings` (or `${project}-bookings` in Terraform)

Core attributes:
- `id` (PK, string UUID)
- `start_date` (YYYY-MM-DD)
- `end_date` (YYYY-MM-DD, exclusive checkout for overnight stays, same as start for day rentals)
- `start_time` and `end_time` (HH:MM, day rentals only)
- `km_pending` (true when a paid-rate booking has no distance yet)
- `status` (`booked|blocked|open_override`)
- `guest_name` (optional)
- `notes` (optional)
- `day_km` (number, default 0)
- `included_km_per_day` (number, default 200 for new bookings; legacy rows default to 0)
- `pricing_policy` (`day_v1` for day rentals, `seasonal_v1` for overnight rentals, `fixed` for agreed rates)
- `nightly_rate` (number; agreed rate for fixed bookings, average rate for seasonal bookings; seasonal totals are always recalculated per night, not from the stored rounded average)
- `cleaning_fee` (number, default 100)
- `km_rate` (number, default 0.50)
- `estimate_total` (number, computed and stored)
- `created_at`, `updated_at` (RFC3339 UTC)

Suggested indexes:
- `GSI1PK = month_key` (`YYYY-MM`) for fast month view fetches
- `GSI1SK = start_date`

### API endpoints
Add booking endpoints:
- `POST /bookings` → create booking/block
- `GET /bookings?from=YYYY-MM-DD&to=YYYY-MM-DD` → date-range query
- `GET /bookings/diesel-price` returns the latest dated Swiss diesel price in CHF/L from the [TCS price table](https://www.tcs.ch/de/camping-reisen/reiseinformationen/wissenswertes/fahrkosten-gebuehren/benzinpreise-schweiz.php). The handler caches results for six hours. If unavailable, the UI uses its dated fallback. The lookup runs separately from availability.
- `GET /bookings/:id`
- `PUT /bookings/:id` → adjust status/notes/rates/day_km/date range
- `DELETE /bookings/:id` (or safer: set `status=blocked`/`cancelled`)

Validation rules:
- Overnight bookings require `end_date > start_date`. Day bookings require equal dates and `start_time < end_time`.
- no overlap between `booked` or `blocked` entries
- `day_km >= 0`
- rates and fees must be non-negative

Conflict logic:
- Reject overlapping booked or blocked dates. The availability check uses the same date boundaries and statuses.

## Frontend design

### New UI area
Add a `Booking` tab in the top switcher near existing views.

Page sections:
1. **Calendar grid** (month view first)
2. **Legend** (green/open, red/booked, yellow/blocked)
3. **Estimate step**: dates and estimated total km, availability, and price breakdown
4. **Booking step**: guest name and optional note, then save
5. **Owner details**: payment, actual km, notes, internal use, and blocked dates
5. **Booking list** (sortable by start date)

### Visual behavior
- Calendar day color priority when multiple records touch same day:
  1. `booked` (red)
  2. `blocked` (yellow)
  3. `timed` (blue)
  4. `open` (green)
- Opaque fills for all statuses as requested.
- Add accessible text labels and ARIA hints for colorblind accessibility.

## Implementation phases with rough effort

### Phase 1 — Data & API foundation (1.5 to 2.5 days)
- Terraform: bookings table + IAM updates
- Go backend: booking models, handlers, validation, overlap checks
- API wiring and CORS alignment
- Basic unit tests for estimator and overlap detection

### Phase 2 — Booking tab + month calendar (2 to 3 days)
- New Booking tab component
- Month calendar rendering and status coloring
- GET/POST integration
- Live estimate in form

### Phase 3 — Editing, polish, and resilience (1.5 to 2.5 days)
- Edit/cancel flow
- Error states + optimistic refresh
- Keyboard navigation/accessibility + mobile layout fixes
- Extra tests (frontend interactions + backend validation edge cases)

**Total:** ~5 to 8 business days for a solid MVP.

## Cost estimate examples
- Example A: 3 nights in April–October, 0 km estimated
  - `3*100 + 100 = 400 CHF` (600 km included)
- Example B: 2 nights in November–March, 520 km estimated
  - `2*75 + 100 + (520-400)*0.5 = 310 CHF`
- Example C: blocked day (no booking)
  - `0 CHF` (unless you later define internal opportunity cost)

## Suggested acceptance criteria
- Booking tab visible and functional
- Date-range view loads in < 1s for one-month query under normal volume
- Overlapping bookings are rejected with clear message
- Calendar colors exactly match:
  - timed = blue opaque
  - open = green opaque
  - booked = red opaque
  - blocked = yellow opaque
- Estimate panel updates instantly from form values
- Bookings persisted in a separate table and retrievable by month range

## Future enhancements (after MVP)
- Week/day views
- iCal import/export
- Seasonal or weekend pricing rules
- Deposit + payment status
- Role-based permissions (admin can block, others only request)

- Season-boundary example: 31 October–3 November, 600 km estimated: `1*100 + 2*75 + 100 = 350 CHF` (3 nights; return date excluded).
