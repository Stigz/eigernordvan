import { useMemo } from "react";
import { buildCostForecast } from "./forecasting";

const formatChf = (value) =>
  new Intl.NumberFormat("de-CH", {
    style: "currency",
    currency: "CHF",
    minimumFractionDigits: 2,
  }).format(Number(value || 0));

const formatDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
    return value || "—";
  }
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("de-CH").format(new Date(year, month - 1, day));
};

const SummaryCard = ({ label, value, hint, highlighted = false }) => (
  <article className={`summary-card compact-summary-card ${highlighted ? "cost-forecast-remaining-card" : ""}`}>
    <p className="summary-label">{label}</p>
    <p className="summary-value">{formatChf(value)}</p>
    <p className="summary-hint">{hint}</p>
  </article>
);

export default function CostForecastPanel({ costEntries = [], fuelEntries = [], costSyncStatus, fuelSyncStatus }) {
  const forecast = useMemo(
    () => buildCostForecast(costEntries, new Date(), { fuelEntries }),
    [costEntries, fuelEntries],
  );
  const syncWarning = costSyncStatus?.state === "error" || fuelSyncStatus?.state === "error";
  const stillLoading = costSyncStatus?.state === "loading" || fuelSyncStatus?.state === "loading";

  return (
    <div className="cost-forecast-layout">
      <section className="card cost-forecast-card">
        <header>
          <p className="eyebrow">Cash planning</p>
          <h1>{forecast.year} cost forecast</h1>
          <p className="subtitle">
            Estimated from the cost and diesel histories through {formatDate(forecast.asOf)}. Vehicle purchase, build investments,
            income, and internal transfers are excluded.
          </p>
        </header>

        {syncWarning && (
          <div className="status error">
            Some live history could not be loaded. The figures below may use the locally saved copy and should be checked again.
          </div>
        )}
        {!syncWarning && stillLoading && <div className="status loading">Refreshing the latest cost history…</div>}

        <div className="summary-grid cost-forecast-summary-grid">
          <SummaryCard label="Estimated annual need" value={forecast.annualEstimate} hint="Fixed bills plus variable reserves" />
          <SummaryCard label="Recorded this year" value={forecast.paidOrSpent} hint="Matching cost and diesel entries" />
          <SummaryCard
            label="Still to pay or reserve"
            value={forecast.remaining}
            hint={`Fixed ${formatChf(forecast.fixedRemaining)} · variable ${formatChf(forecast.variableRemaining)}`}
            highlighted
          />
          <SummaryCard
            label="Monthly reserve from now"
            value={forecast.monthlyReserve}
            hint={`Across ${forecast.monthsRemaining} months through December`}
          />
        </div>

        <div className="cost-forecast-note">
          <strong>Planning estimate:</strong> “Recorded” means a matching cost exists in the ledger; it does not confirm the legal
          payment status of an invoice. Expected dates follow the latest matching payment in the history, so check the actual invoice
          when it arrives.
        </div>

        <section className="cost-forecast-section">
          <header>
            <div>
              <p className="eyebrow">Recurring bills</p>
              <h2>Fixed costs</h2>
            </div>
            <strong>Still expected: {formatChf(forecast.fixedRemaining)}</strong>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Annual estimate</th>
                  <th>Recorded {forecast.year}</th>
                  <th>Still expected</th>
                  <th>Expected by</th>
                  <th>Basis</th>
                </tr>
              </thead>
              <tbody>
                {forecast.fixed.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{row.label}</strong></td>
                    <td>{formatChf(row.estimate)}</td>
                    <td>{formatChf(row.actual)}</td>
                    <td className={row.remaining > 0 ? "cost-forecast-amount-due" : ""}>{formatChf(row.remaining)}</td>
                    <td>
                      <span className={`cost-forecast-status ${!row.hasEstimate ? "missing" : row.isPaid ? "paid" : "upcoming"}`}>
                        {!row.hasEstimate ? "No history" : row.isPaid ? `Recorded ${formatDate(row.dueDate)}` : formatDate(row.dueDate)}
                      </span>
                    </td>
                    <td className="cost-forecast-basis">{row.basis}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="cost-forecast-section">
          <header>
            <div>
              <p className="eyebrow">Irregular costs</p>
              <h2>Variable annual reserves</h2>
            </div>
            <strong>Reserve remaining: {formatChf(forecast.variableRemaining)}</strong>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Cost group</th>
                  <th>Annual budget</th>
                  <th>Spent {forecast.year}</th>
                  <th>Reserve remaining</th>
                  <th>Fund by</th>
                  <th>Basis</th>
                </tr>
              </thead>
              <tbody>
                {forecast.variable.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{row.label}</strong></td>
                    <td>{formatChf(row.estimate)}</td>
                    <td>{formatChf(row.actual)}</td>
                    <td className={row.remaining > 0 ? "cost-forecast-amount-due" : ""}>{formatChf(row.remaining)}</td>
                    <td>{formatDate(row.dueDate)}</td>
                    <td className="cost-forecast-basis">{row.basis}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="cost-forecast-section cost-forecast-history">
          <header>
            <div>
              <p className="eyebrow">Reference</p>
              <h2>Running costs by year</h2>
            </div>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Year</th>
                  <th>Fixed costs</th>
                  <th>Variable costs</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {forecast.history.map((row) => (
                  <tr key={row.year}>
                    <td><strong>{row.year}{row.isCurrentYear ? " to date" : ""}</strong></td>
                    <td>{formatChf(row.fixed)}</td>
                    <td>{formatChf(row.variable)}</td>
                    <td>{formatChf(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </section>
    </div>
  );
}
