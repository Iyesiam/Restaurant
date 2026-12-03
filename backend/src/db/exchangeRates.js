import { pool } from "./pool.js";
import { BASE_CURRENCY, CURRENCY_NAMES } from "../config/currencies.js";
import { notSuperAdmin } from "./visibility.js";

function toRate(row) {
  return {
    code: row.code,
    name: CURRENCY_NAMES[row.code] ?? row.code,
    rwfPerUnit: Number(row.rwfPerUnit),
    isActive: !!row.isActive,
    updatedAt: row.updatedAt,
    updatedByName: row.updatedByName ?? null,
  };
}

/** Every rate kept, by code; `activeOnly` for what customers can choose. */
export async function listRates({ activeOnly = false } = {}) {
  const [rows] = await pool.query(
    `SELECT r.code, r.rwf_per_unit AS rwfPerUnit, r.is_active AS isActive, r.updated_at AS updatedAt,
            CASE WHEN r.updated_by IS NULL THEN NULL WHEN ${notSuperAdmin("r.updated_by")} THEN u.full_name ELSE 'Super admin' END AS updatedByName
     FROM exchange_rates r LEFT JOIN users u ON u.id = r.updated_by
     ${activeOnly ? "WHERE r.is_active = 1" : ""} ORDER BY r.code = 'USD' DESC, r.code ASC`,
  );
  return rows.map(toRate);
}

/** Adds the currency or changes its rate (and whether visitors can choose it). */
export async function saveRate(code, { rwfPerUnit, isActive }, userId) {
  await pool.execute(
    `INSERT INTO exchange_rates (code, rwf_per_unit, is_active, updated_by) VALUES (?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE rwf_per_unit = new.rwf_per_unit, is_active = new.is_active, updated_by = new.updated_by`,
    [code, rwfPerUnit, isActive ? 1 : 0, userId],
  );
}

export async function deleteRate(code) {
  const [result] = await pool.execute("DELETE FROM exchange_rates WHERE code = ?", [code]);
  return result.affectedRows > 0;
}

/** What customers may switch between: RWF first, then each active rate. */
export async function publicCurrencies() {
  const rates = await listRates({ activeOnly: true });
  return [{ code: BASE_CURRENCY, name: CURRENCY_NAMES[BASE_CURRENCY], rwfPerUnit: 1 }, ...rates.map(({ code, name, rwfPerUnit }) => ({ code, name, rwfPerUnit }))];
}
