import { findBranch } from "../db/branches.js";
import { MODES, buildStatistics } from "../db/statistics.js";
import { MODE, statisticsWorkbook } from "../exports/excel.js";
import { fileName, sendFile } from "../pdf/kit.js";
import { statisticsPdf } from "../pdf/statistics.js";
import { HttpError } from "../utils/http.js";
import { oneOf, parseId } from "../utils/validate.js";

// Statistics (head office): sales and orders over a chosen period, on the
// page and as Excel or PDF. GET only, so nothing here changes data.

const MAX_DAYS = 366;

function day(value, label) {
  const text = String(value ?? "");
  const date = new Date(`${text}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new HttpError(400, `${label} must be a date (YYYY-MM-DD)`);
  }
  return text;
}

/** The period and filters from the query string, with the words that describe them. */
async function parseQuery(query) {
  const today = new Date().toISOString().slice(0, 10);
  const to = query.to ? day(query.to, "The end date") : today;
  const from = query.from ? day(query.from, "The start date") : new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86400_000).toISOString().slice(0, 10);
  if (from > to) throw new HttpError(400, "The start date must be before the end date");
  if ((Date.parse(to) - Date.parse(from)) / 86400_000 + 1 > MAX_DAYS) throw new HttpError(400, `Statistics cover at most ${MAX_DAYS} days`);

  const filters = { from, to };
  const words = [];
  if (query.branchId) {
    const branch = await findBranch(parseId(query.branchId, "branch"), { includeDeleted: true });
    if (!branch) throw new HttpError(400, "That branch does not exist");
    filters.branchId = branch.id;
    words.push(branch.name);
  }
  filters.mode = oneOf(query.mode, MODES, "way of ordering");
  if (filters.mode) words.push(MODE[filters.mode]);
  return { filters, words };
}

// GET /admin/statistics?from=&to=&branchId=&mode=
export async function getStatistics(req, res) {
  const { filters, words } = await parseQuery(req.query);
  res.json({ ...(await buildStatistics(filters)), filters: words });
}

// GET /admin/statistics/export.xlsx?…
export async function exportExcel(req, res) {
  const { filters, words } = await parseQuery(req.query);
  const buffer = await statisticsWorkbook(await buildStatistics(filters), { filters: words, generatedBy: req.user.fullName });
  sendFile(res, buffer, fileName("xlsx", "Servia Sales", filters.from, "to", filters.to), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

// GET /admin/statistics/export.pdf?…
export async function exportPdf(req, res) {
  const { filters, words } = await parseQuery(req.query);
  const buffer = await statisticsPdf(await buildStatistics(filters), { filters: words, generatedBy: req.user.fullName });
  sendFile(res, buffer, fileName("pdf", "Servia Sales", filters.from, "to", filters.to), "application/pdf");
}
