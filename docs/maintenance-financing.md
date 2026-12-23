# Maintenance and financing workspace

## Navigation decision

Three structures were considered:

1. All views as top tabs: quick direct access, but the current ten tabs overflow on phones and place archived calculations beside daily actions.
2. One home dashboard plus a menu: fewer tabs, but adds an extra navigation step for common entries.
3. Five main areas with a small second row: **Nutzung**, **Buchung**, **Unterhalt**, **Finanzen**, **Archiv**. This is the implemented structure. Every existing view remains reachable. Switching main areas remembers the last subview in that area during the session.

Unterhalt contains upcoming work, service history, and the existing monthly own-work log. Finanzen contains a funding overview, the existing simple accounting, invoices/costs, and the existing detailed annual forecast. Historical costs, archived maintenance jobs, and the older accounting model live under Archiv.

## Vehicle context

Previous purchase documents identify a Mercedes-Benz Sprinter 316 CDI 4x4 with a camper conversion, handed over in 2020 at 258,500 km. The page identifies these as previous documents. The latest odometer comes from live trip and measured fuel records; estimated fills are excluded. Previous insurance documents name TCS/Baloise. Current selected coverage and deductibles remain unconfirmed. The previously discussed door/bodywork damage is a contextual open item, not a fabricated completed service or a cost estimate.

No service intervals, next inspection date, OEM part numbers, suppliers, or repair prices are guessed. Add these from the service book, registration document, invoices and quotes when available.

## Service records

`GET /maintenance` and `PUT /maintenance` persist a separate workspace item in the existing costs table. It is excluded from cost-entry scans. `revision` uses a DynamoDB conditional write to stop an older browser from overwriting newer changes. Errors retain the visible draft. Records can be archived and restored; there is no permanent-delete workflow.

Each record supports a title, planned/completed status, service date, odometer, next due date/km, workshop, invoice reference, notes/source, an optional quote budget in CHF, and a linked cost invoice. Each part supports name/material, part number, supplier, quantity, optional unit price, and CHF/EUR. Unknown values stay blank.

Completed services require a date. A reminder becomes due when either the entered date or the entered kilometre limit is reached. Completed records can also carry the next reminder. A recorded historical repair invoice appears as a financial source ready for service details; it is not treated as proof of a particular service interval.

## Accounting connection

An existing expense can be linked to one service record. “Kostenbeleg erfassen” opens the current costs form with the service title/date/reference; the user supplies the actual CHF invoice amount and payer. The resulting cost has `source_type=maintenance`, `source_id=<service id>` and is recognized automatically by that service. Part prices and quote budgets do not create accounting charges. Actual invoices continue through the current costs ledger and simple accounting unchanged.

Supplier statistics are based on recorded completed-service part lines and remain separate by currency. They exclude labour, freight and other invoice items unless explicitly entered as lines. Whole-invoice repair costs are shown by year. Neither a stored invoice nor a booked rental proves a reconciled bank payment.

## Funding overview

The existing annual forecast supplies fixed bills, maintenance allowance, diesel/travel and other running costs. The annual planning inputs are expected owner kilometres, net rental contribution, and an optional additional reserve to build. The current simple accounting km rate is read from this browser's existing accounting settings; the plan itself is shared on the server.

Formula:

```
planned repair top-up = max(uninvoiced planned jobs due this year or undated
                            - remaining repair allowance, 0)
annual funding need = existing annual forecast + repair top-up + extra reserve
annual gap = funding need - owner km × accounting km rate - planned net rental contribution
optional monthly amount per person = max(annual gap, 0) / number of people / 12
```

Future-dated jobs after the planning year and archived jobs are excluded. Already invoiced jobs are not added again. Net rental contributions exclude direct rental expenses not already budgeted, preventing the same expense being subtracted in both places. The optional monthly amount is an illustrative funding choice, not a new obligation or settlement rule. Existing bank funds are not automatically deducted. Purchase/build investment and former ownership/equity questions remain separate.

## Incoming service history

For each event, the useful fields are date, km, work done, workshop, invoice number, amount/currency, payer, parts, part numbers, supplier and next due date/km if actually documented. Preserve the original documents. Link an existing cost before adding a new invoice to avoid duplicates. Missing details remain visibly unknown.

The full backup export includes `maintenance` and the raw workspace item. The downloadable Excel backup has maintenance records, a separate parts sheet with service references, and a separate finance-plan sheet.
