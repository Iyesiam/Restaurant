import { closesAt, isOpenAt, nextOpening } from "./hours.js";

/**
 * Whether a branch takes orders now, in words and moments: open (by its hours),
 * paused (staff stopped orders for a while), and when it next opens or closes.
 */
export function branchState(branch, now = new Date()) {
  const open = branch.isActive && isOpenAt(branch.hours, now);
  const paused = !!branch.pausedUntil && new Date(branch.pausedUntil) > now;
  const opensAt = open ? null : nextOpening(branch.hours, now);
  return {
    open,
    paused,
    acceptingOrders: open && !paused,
    opensAt: opensAt?.toISOString() ?? null,
    closesAt: open ? (closesAt(branch.hours, now)?.toISOString() ?? null) : null,
    pausedUntil: paused ? new Date(branch.pausedUntil).toISOString() : null,
  };
}

/** Kilometres between two points (haversine). */
export function kilometres(a, b) {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
