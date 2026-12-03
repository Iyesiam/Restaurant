import { BASE_CURRENCY, CURRENCY_NAMES } from "../config/currencies.js";
import { deleteRate, listRates, saveRate } from "../db/exchangeRates.js";
import { HttpError } from "../utils/http.js";
import { parseFlag } from "../utils/validate.js";

// Exchange rates (head office): view_exchange_rates to see the rates,
// manage_exchange_rates to add, change and remove them. A rate is how many
// RWF one unit of the currency is worth.

function parseCode(value) {
  const code = String(value ?? "").toUpperCase();
  if (code === BASE_CURRENCY) throw new HttpError(400, "Rates are measured in RWF, so RWF itself has none");
  if (!CURRENCY_NAMES[code]) throw new HttpError(400, "Choose a currency from the list");
  return code;
}

// GET /admin/exchange-rates — the rates kept, and the currencies one can be added for
export async function getRates(req, res) {
  const rates = await listRates();
  const kept = new Set(rates.map((r) => r.code));
  res.json({
    base: BASE_CURRENCY,
    rates,
    available: Object.entries(CURRENCY_NAMES)
      .filter(([code]) => code !== BASE_CURRENCY && !kept.has(code))
      .map(([code, name]) => ({ code, name })),
  });
}

// PUT /admin/exchange-rates/:code — { rwfPerUnit, isActive? }: adds the currency or updates its rate
export async function putRate(req, res) {
  const code = parseCode(req.params.code);
  const raw = req.body.rwfPerUnit;
  if (raw === undefined || raw === null || raw === "") throw new HttpError(400, `Say how many RWF one ${code} is worth`);
  const rwfPerUnit = Number(raw);
  if (!Number.isFinite(rwfPerUnit) || rwfPerUnit <= 0 || rwfPerUnit > 1_000_000_000) throw new HttpError(400, `The ${code} rate must be a number above zero`);
  const current = (await listRates()).find((r) => r.code === code);
  const isActive = req.body.isActive === undefined ? (current?.isActive ?? true) : parseFlag(req.body.isActive);
  await saveRate(code, { rwfPerUnit, isActive }, req.user.id);
  const rate = (await listRates()).find((r) => r.code === code);
  res.status(current ? 200 : 201).json({ message: current ? `${code} rate updated` : `${code} added`, rate });
}

// DELETE /admin/exchange-rates/:code — customers can no longer choose it
export async function removeRate(req, res) {
  const code = parseCode(req.params.code);
  if (!(await deleteRate(code))) throw new HttpError(404, `There is no ${code} rate`);
  res.json({ message: `${code} removed` });
}
