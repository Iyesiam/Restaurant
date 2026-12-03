"use client";

import Link from "next/link";
import { ArrowRight, Minus, Plus, ShoppingBag, Trash2, UtensilsCrossed } from "lucide-react";
import { IconCircle } from "@/components/ui/IconCircle";
import { cn } from "@/lib/cn";
import { MODE_LABEL } from "@/lib/shop";
import type { PublicBranch } from "@/lib/shop";
import { useCart } from "./Cart";
import { Price } from "./Currency";

/** A line's quantity: − and + (− on the last one removes it). */
function Quantity({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex items-center gap-1 rounded-full bg-subtle p-0.5">
      <button type="button" aria-label={value === 1 ? `Remove ${label}` : `One fewer ${label}`} onClick={() => onChange(value - 1)} className="flex size-8 items-center justify-center rounded-full bg-surface text-ink shadow-card active:scale-95">
        {value === 1 ? <Trash2 className="size-3.5" aria-hidden /> : <Minus className="size-3.5" aria-hidden />}
      </button>
      <span className="w-6 text-center text-sm font-semibold text-ink tabular-nums">{value}</span>
      <button type="button" aria-label={`One more ${label}`} onClick={() => onChange(value + 1)} className="flex size-8 items-center justify-center rounded-full bg-ink text-on-ink active:scale-95">
        <Plus className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

/**
 * The cart: each line with its options and quantity, the total so far, what
 * delivery adds, and the way to checkout. In words when empty.
 */
export function CartPanel({ branch, className, onCheckout }: { branch?: PublicBranch | null; className?: string; onCheckout?: () => void }) {
  const cart = useCart();
  const delivery = cart.mode === "delivery" && branch?.delivery ? branch.delivery : null;
  const short = delivery ? Math.max(0, delivery.minOrder - cart.subtotal) : 0;

  return (
    <div className={cn("flex flex-col", className)}>
      <div className="flex items-center gap-3">
        <IconCircle icon={ShoppingBag} size="xl" tone="brand" />
        <div className="min-w-0">
          <p className="text-lg font-semibold text-ink">Your order</p>
          <p className="truncate text-xs text-muted">
            {cart.branch ? `${cart.branch.name} · ${cart.table ? cart.table.label : MODE_LABEL[cart.mode]}` : "Choose a branch to start"}
          </p>
        </div>
      </div>

      {cart.lines.length === 0 ? (
        <div className="my-6 flex flex-1 flex-col items-center justify-center rounded-panel border border-dashed border-line p-6 text-center">
          <IconCircle icon={UtensilsCrossed} size="2xl" />
          <p className="mt-3 font-semibold text-ink">Your cart is empty</p>
          <p className="mt-1 text-sm text-muted">Tap the + on a dish to add it.</p>
        </div>
      ) : (
        <ul className="mt-4 min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {cart.lines.map((l) => (
            <li key={l.key} className="flex gap-3 py-3">
              <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-subtle">
                {l.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={l.photoUrl} alt="" className="size-full object-cover" />
                ) : (
                  <UtensilsCrossed className="size-5 text-muted" aria-hidden />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{l.name}</p>
                {l.optionsText && <p className="text-xs text-muted">{l.optionsText}</p>}
                {l.note && <p className="text-xs text-muted italic">“{l.note}”</p>}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <Quantity value={l.quantity} onChange={(n) => cart.setQuantity(l.key, n)} label={l.name} />
                  <Price amount={l.unitPrice * l.quantity} className="text-sm font-semibold text-ink tabular-nums" />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {cart.lines.length > 0 && (
        <div className="mt-3 space-y-2 rounded-panel bg-subtle p-3.5 text-sm">
          <p className="flex justify-between text-ink-2">
            <span>Food</span> <Price amount={cart.subtotal} className="font-medium text-ink tabular-nums" />
          </p>
          {delivery && (
            <p className="flex justify-between text-ink-2">
              <span>Delivery</span> {delivery.fee ? <Price amount={delivery.fee} className="font-medium text-ink tabular-nums" /> : <span className="font-medium text-ink">Free</span>}
            </p>
          )}
          <p className="flex items-baseline justify-between border-t border-line pt-2 text-base font-semibold text-ink">
            <span>Total</span> <Price amount={cart.subtotal + (delivery?.fee ?? 0)} charged className="text-right tabular-nums" />
          </p>
          {short > 0 && (
            <p className="text-xs font-medium text-warning">
              Delivery starts at <Price amount={delivery!.minOrder} /> of food: add <Price amount={short} /> more, or choose pick-up.
            </p>
          )}
        </div>
      )}

      <Link
        href="/checkout"
        onClick={onCheckout}
        aria-disabled={!cart.lines.length || short > 0}
        className={cn(
          "mt-3 flex h-12 items-center justify-center gap-2 rounded-full bg-brand text-[15px] font-semibold text-on-brand shadow-pop transition-transform active:scale-[0.98]",
          (!cart.lines.length || short > 0) && "pointer-events-none opacity-45 shadow-none",
        )}
      >
        Checkout <IconCircle icon={ArrowRight} size="md" tone="inherit" />
      </Link>
    </div>
  );
}
