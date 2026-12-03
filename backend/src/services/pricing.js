import { branchMenu } from "../db/menu.js";
import { HttpError } from "../utils/http.js";
import { parseId, parseInteger, parseOptionalText } from "../utils/validate.js";

// What an order costs, worked out here from the branch's menu: the browser
// sends only which dishes, how many and which options. A dish must be on the
// branch's menu and not sold out; each option group's limits are checked.

export const MAX_LINES = 30;

/**
 * items: [{ dishId, quantity, choiceIds?, note? }] → { lines: [{ dishId, name, optionsText, unitPrice, quantity, lineTotal, note }], subtotal }
 */
export async function priceItems(branchId, items) {
  if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, "The order is empty: add a dish first");
  if (items.length > MAX_LINES) throw new HttpError(400, `At most ${MAX_LINES} lines in one order`);
  const menu = await branchMenu(branchId);
  const dishes = new Map(menu.flatMap((c) => c.dishes).map((d) => [d.id, d]));

  const lines = items.map((item, i) => {
    const dish = dishes.get(parseId(item?.dishId, "dish"));
    if (!dish) throw new HttpError(409, `Line ${i + 1}: this dish is not on this branch's menu any more`);
    if (dish.soldOut) throw new HttpError(409, `${dish.name} is sold out at the moment: remove it to order`);
    const quantity = parseInteger(item.quantity, `${dish.name}: how many`, { min: 1, max: 50 });
    const chosen = Array.isArray(item.choiceIds) ? [...new Set(item.choiceIds.map((c) => parseId(c, "option")))] : [];

    let unitPrice = dish.price;
    const words = [];
    const known = new Set();
    for (const group of dish.optionGroups) {
      const picks = group.choices.filter((c) => chosen.includes(c.id));
      picks.forEach((c) => known.add(c.id));
      if (picks.length < group.minChoices) {
        throw new HttpError(400, group.minChoices === 1 && group.maxChoices === 1 ? `${dish.name}: choose a ${group.name.toLowerCase()}` : `${dish.name}: choose at least ${group.minChoices} in "${group.name}"`);
      }
      if (picks.length > group.maxChoices) throw new HttpError(400, `${dish.name}: at most ${group.maxChoices} in "${group.name}"`);
      unitPrice += picks.reduce((t, c) => t + c.priceDelta, 0);
      if (picks.length) words.push(picks.map((c) => c.name).join(", "));
    }
    if (chosen.some((id) => !known.has(id))) throw new HttpError(400, `${dish.name}: one of the options is not available any more`);
    unitPrice = Math.max(0, unitPrice);

    return {
      dishId: dish.id,
      name: dish.name,
      optionsText: words.join(" · ") || null,
      unitPrice,
      quantity,
      lineTotal: unitPrice * quantity,
      note: parseOptionalText(item.note, `${dish.name}: the note`, 200),
    };
  });
  return { lines, subtotal: lines.reduce((t, l) => t + l.lineTotal, 0) };
}
