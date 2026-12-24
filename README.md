# Van Usage Logging MVP

## MVP intent
This repository contains a minimal vehicle usage logging system. It is designed for a low-traffic, high-trust environment where the goal is habit formation, not automation. The user manually logs odometer readings, and the backend calculates distance and cost.

## Append-only philosophy
The ledger is append-only. Every entry is a new event. **No updates or deletes.**
If a correction is needed in the future, the system should write a new event that references the original.

## Architecture
- **Frontend:** React + Vite single-page form (`frontend/`)
- **Backend:** Go AWS Lambda (`backend/`)
- **API:** API Gateway HTTP (`/trip`, `/trips`, `/bookings`, `/work`, `/costs`)
- **Storage:** DynamoDB tables for ledger, bookings, monthly work log, and costs (`id` primary key)

The booking page offers overnight stays and same-day rentals. Overnight guests pick up the van with a full diesel tank and refill it before returning it. Day rentals include diesel in the kilometre rate. Guests can leave the distance blank to see the minimum rental price and a question mark for unknown costs. For overnight stays, supplying a distance estimates diesel for the entire trip at 13 L/100 km using the dated Swiss TCS average. Overnight guests pay for fuel at the pump. The booking and accounting amounts exclude it.

- **Day rentals** use one date and local pick-up and return times. The price is CHF 10 plus CHF 0.50 for every kilometre, including diesel. There is no cleaning fee. Adjacent time slots are allowed.
- **Overnight stays** cost CHF 75 per night from November through March and CHF 100 per night from April through October. Each night includes 200 km. Extra kilometres cost CHF 0.50 each and standard cleaning costs CHF 100. Each occupied night uses its own date to determine the rate. The return date is free for new bookings.

Owners can update payment and actual kilometres after saving. Previous fixed-rate bookings keep their agreed rates unless the owner applies seasonal pricing. See the [booking rules and API](docs/booking-calendar-plan.md).

The website is served at **https://www.eigernordvan.ch**. The domain and its DNS are managed at Infomaniak: `www` is a CNAME to CloudFront, the bare domain redirects to `www`, and the two `acm-validations.aws` CNAMEs must stay so that the HTTPS certificate can renew. The original CloudFront address keeps working.

The start page offers three clearly separated entry points: **Van buchen** (`#book`) for public availability, price estimates and guest booking; **Diesel & km erfassen** (`#log`) for guided entry without history/accounting; and **Verwaltung** (`#workspace/km`) for the full workspace. The header lets visitors switch sections or return to the start at any time. Management requires the shared passcode, remembers access for the browser tab/session, and offers a lock button. Old workspace links still open their original view after unlocking; `#booking` opens standalone booking. This is a lightweight frontend access gate for the existing high-trust setup, not server-side authentication. Public booking loads anonymised availability and does not display owner booking records or editing/payment controls.

The site offers a DE/EN switch in the upper right. German is the default for new visitors; the selection is saved in the browser for later visits.

The navigation groups everyday use, booking, maintenance, finances and archives. Maintenance records capture upcoming jobs and completed services with dates/km, workshop, invoice references, parts, OEM part numbers, suppliers, quantities and CHF/EUR unit prices. Existing repair invoices can be linked; parts and planning estimates do not add charges. The Finance overview reuses the annual forecast and current simple-accounting km rate to show an optional annual funding scenario. All existing accounting rules remain unchanged. Shared maintenance and finance-plan data use `GET/PUT /maintenance`, with revision checks and inclusion in full and Excel backups. See [workspace design](docs/maintenance-financing.md).
- **Infrastructure:** Terraform (`infra/`)

## Data model (MVP)
Each ledger entry stores:
- `id` (UUID)
- `timestamp` (RFC3339 UTC)
- `user_name`
- `start_km`
- `end_km`
- `delta_km`
- `trip_cost_chf`
- `event_type` = `trip_manual`

## Future extensions (documented only)
These are intentionally **not** implemented yet. They should attach as new ledger events or extra attributes without changing existing rows:
- Odometer photo + OCR
- Confidence flags
- Review states
- Admin dashboard

## Missed diesel fills
The Diesel view has a separate entry for definite fills without receipts. Choose a date range and payer. Logged trips supply the distance, which can be corrected. The app suggests CHF/L and L/100 km from recorded fills when available; both can be edited. Enter the approximate CHF spent to see estimated litres (`CHF ÷ CHF/L`) and the implied L/100 km for that distance. The entry can be edited later. Its cost participates in accounting on the period end date, while its estimated litres are excluded from measured fuel-efficiency intervals. When recorded full fills bracket the period and their odometer difference matches the entered distance, the history also shows a modeled total L/100 km including those recorded fills.

## Local development
### Frontend
```bash
cd frontend
npm install
npm run dev
```
Set `VITE_API_URL` to the API Gateway URL (see Terraform outputs).

### Backend (local build)
```bash
cd backend
go build -o dist/main
```

## Deployment (AWS)
The Makefile has targets that build and deploy with Terraform.

```bash
make deploy
```

This runs:
1. `go build` for the Lambda binary
2. `zip` packaging
3. `terraform init` and `terraform apply` in `infra/`
4. frontend build, S3 sync, and CloudFront invalidation

### Telegram notifications

The backend posts a short German message to a Telegram chat whenever a booking, trip, fuel fill or single accounting entry is added, changed or deleted. Historical imports are skipped. Telegram problems never block a save.

Create a bot with `@BotFather`, add it to the chat and write `/start` there. Then run the setup script and the Deploy workflow. The script asks for the token without showing it, sends a test message and stores both values as GitHub Actions secrets (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`), never in this public repository:

```bash
./scripts/telegram-setup.sh
```

Without both secrets, notifications stay off. A manual `make deploy` needs `TF_VAR_telegram_bot_token` and `TF_VAR_telegram_chat_id`, otherwise it turns them off.

## API contract
`POST /trip`
```json
{
  "user_name": "Alex",
  "start_km": 12345,
  "end_km": 12410
}
```

Response includes calculated `delta_km` and `trip_cost_chf`.

`GET /trips`
```json
{
  "items": [
    {
      "id": "uuid",
      "timestamp": "2026-03-21T10:00:00Z",
      "user_name": "Alex",
      "start_km": 12345,
      "end_km": 12410,
      "delta_km": 65,
      "trip_cost_chf": 32.5,
      "event_type": "trip_manual"
    }
  ]
}
```

`PUT /trip/{id}` and `DELETE /trip/{id}` are also supported for correcting or removing existing entries.

For `user_name: "Vermietung"`, completed trips can also store `rental_amount_chf` (actual CHF received, including an explicit zero for a free rental) and `rental_received_by` (`Nic`, `Luki`, `Kayla`, `Jeanne`, or `shared_pot`). An optional `rental_note` stores the renter’s name or a reference (up to 1000 characters), including while payment is still open. Both payment fields are required to resolve the payment. Omit both to leave or reopen the rental as **Open**; existing rentals without these fields remain open. Rental kilometres never create owner usage charges. Received rental money is derived from the trip into both accounting calculations, with personally held income included in the recipient’s settlement. Editing, reopening or deleting the trip updates that income without a separate cost entry. Do not also enter the same payment manually under Costs. Trip fields are included in JSON and Excel backups.


`GET /work` and `PUT /work`
```json
{
  "entries": [
    {
      "id": "uuid",
      "person": "Nic",
      "month": "2026-05",
      "days": 1.5,
      "work_notes": "Insulated side walls and fixed wiring"
    }
  ]
}
```
This stores and retrieves the monthly Work log state from the dedicated work table. Days must be non-negative and use half-day increments.

`GET /costs` and `PUT /costs`
```json
{
  "entries": [
    {
      "id": "uuid",
      "date": "2026-04-08",
      "type": "expense",
      "amount_chf": 120.5,
      "description": "Insurance",
      "category": "insurance",
      "paid_by": "Nic",
      "participants": ["Nic", "Kayla"],
      "historical_only": false,
      "bucket": "shared_running",
      "funding_account": "personal",
      "allocation_basis": "equal",
      "affects_live_balance": true
    }
  ]
}
```
This stores and retrieves the Costs workspace state for shared expense, income, and settlement tracking from the dedicated costs table. On first read after the table split, legacy cost entries are copied from the old shared work table into the costs table.

`POST /costs`, `PUT /costs/{id}`, and `DELETE /costs/{id}` are also supported for per-entry create/update/delete operations.

### Private receipts

In **Finanzen → Belege & Kosten**, attach one PDF, JPG or PNG (up to 4 MiB) when saving an expense or later under **Details**. **Beleg** opens the download control. A failed upload leaves the saved cost in place. Retry from its row. This never creates another charge.

The receipt service checks the team passcode on the server and issues a 12-hour session. Locking the workspace clears it from the tab. Reopen management to renew access. Keep the verifier in `backend/receipts/service.mjs` aligned with the existing workspace gate when changing the team passcode. The general ledger API retains its previous access model. Do not put private document details in the cost description or notes.

The original files live under `receipts/<cost-id>` in the private versioned backup bucket, subject to the bucket's existing 3,650-day lifecycle. Only the authenticated receipt endpoints list, read and create attachments. The JSON and Excel exports contain no receipt files or download links. Deleting a cost leaves its file in private storage and removes access through the app. Uploads cannot overwrite an existing file.

For private accounting, use `shared_pot` as the virtual shared konto in settlement transfers. A monthly payment from Nic into the pot is recorded as `type: "transfer"`, `from_person: "Nic"`, `to_person: "shared_pot"`, `bucket: "settlement"`, and `allocation_basis: "none"`. A reimbursement from the pot to someone who paid a shared bill personally uses `from_person: "shared_pot"` and `to_person` as that person.

`GET /accounting/settings` and `PUT /accounting/settings`
```json
{
  "schema_version": "2026-06-05",
  "km_rate_chf": 0.5,
  "night_rate_chf": 50,
  "workday_rate_chf": 100,
  "monthly_payment_chf": 50,
  "reserve_target_chf": 2000,
  "surplus_reserve_percent": 70,
  "surplus_historical_repayment_percent": 30
}
```
`PUT /accounting/settings` merges supplied fields with the current settings, so omitted rates keep their previous/default values while explicit zero values are preserved.

`GET /accounting/preview?period=2026-06` returns a read-only monthly accounting projection calculated from stored costs, bookings, trips, work entries, and the current accounting settings. It includes the shared pot, usage and work by person, source entry counts, historical summary, balances, and suggested settlements. If `period` is omitted, the current UTC month is used. The dashboard uses this live preview when saved settings match; unsaved setting edits stay as a local preview until saved.

`POST /accounting/import/historical`
```json
{
  "dry_run": true,
  "import_batch_id": "historical-sheet",
  "entries": [
    {
      "booking_id": "B0001",
      "person": "Nic",
      "description": "Sprinter 4x4",
      "category": "Fahrzeug Anschaffung",
      "debit_account": "1400",
      "credit_account": "2001",
      "debit_chf": 8900,
      "credit_chf": 8900,
      "source_amount": 8900,
      "source_ref": "Quelle_Kosten!B3"
    }
  ]
}
```
Dry-run mode returns row counts, account totals, person totals, duplicates, and reconciliation against the historical sheet acceptance totals. A non-dry-run import writes deterministic historical cost IDs such as `historical-sheet:B0001` and skips existing IDs.

`GET /accounting/monthly-closes` and `POST /accounting/monthly-closes` store immutable monthly accounting snapshots. To close a month, post `{ "period": "2026-06" }`; the backend recalculates the live accounting preview from stored data and snapshots that result. The period must use `YYYY-MM`, and the stored close ID is the same value, so a month can only be closed once. The snapshot includes settings, totals, source entry counts, people-only balances, shared-pot settlement balances, and suggested settlements. The dashboard shows recent closed snapshots in a read-only table. After a month is closed, cost, trip, booking, and work mutations touching that period return `409`; bulk replacement requests may carry unchanged closed rows forward but cannot change or delete them. Corrections should be entered as new cost/settlement entries in an open month rather than overwriting closed history.

`GET /backup/export`
```json
{
  "schema_version": "2026-06-05",
  "generated_at": "2026-06-05T08:00:00Z",
  "tables": {
    "ledger_events": { "table_name": "...", "items": [] },
    "bookings": { "table_name": "...", "items": [] },
    "work": { "table_name": "...", "items": [] },
    "costs": { "table_name": "...", "items": [] }
  },
  "trips": [],
  "fuel": [],
  "bookings": [],
  "work": { "entries": [] },
  "costs": { "entries": [] },
  "accounting_entries": [],
  "accounting_settings": {},
  "accounting_monthly_closes": [],
  "historical_import_batches": []
}
```
This exports a portable full snapshot of all major data domains (km/trips, fuel/diesel, bookings, work, costs, normalized accounting entries, accounting settings, monthly closes, historical import batches) plus raw, paginated exports of every configured DynamoDB table for archival backup. The frontend download button turns those raw table exports and accounting recovery sections into an Excel workbook.

To create compressed artifacts locally:
```bash
./scripts/export-backup.sh "$API_BASE_URL" backups
```

Before deploying accounting changes or importing historical rows, run the preflight gate:
```bash
API_BASE_URL=https://your-api.execute-api.region.amazonaws.com make accounting-preflight
```
If you have exported the `Journal` tab locally, include it for a dry-run reconciliation:
```bash
JOURNAL_CSV=private/journal.local.csv API_BASE_URL=https://your-api.execute-api.region.amazonaws.com make accounting-preflight
```
The preflight command runs backend/frontend checks, exports a live backup, and only dry-runs historical import data. Keep local backup and Journal files out of Git.

If you do not want to run this locally, use the manual GitHub Actions workflow:

1. Open GitHub Actions.
2. Run **Accounting Preflight**.
3. Leave the API override empty to use Terraform output, or paste the API base URL.
4. Keep **Upload backup** enabled.

The workflow uses the same AWS role as deploy, exports `/backup/export`, and uploads the compressed backup plus checksum to the Terraform-managed backup S3 bucket under `accounting-preflight/<run-id>/`. It does not commit backup data to GitHub.

To dry-run the historical Google Sheet import after exporting the `Journal` tab as CSV:
```bash
node scripts/historical-import-from-journal.mjs --input private/journal.local.csv --api "$API_BASE_URL"
```
The script checks the same acceptance totals as the API before sending anything. It uses dry-run mode by default; a real write requires the explicit `--write` flag:
```bash
node scripts/historical-import-from-journal.mjs --input private/journal.local.csv --api "$API_BASE_URL" --write
```

Suggested monthly cron:
```bash
0 2 1 * * /path/to/repo/scripts/export-backup.sh https://your-api.execute-api.region.amazonaws.com /var/backups/van
```

## Notes for future features
- **OCR** would attach a new event (`event_type = trip_ocr`) referencing the original trip ID.
- **Confidence flags** and **review states** should be separate events or attributes on new entries, never updates.
