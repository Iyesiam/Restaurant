"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, LayoutDashboard, ReceiptText, Store } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { ButtonLink } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { IconCircle } from "@/components/ui/IconCircle";
import { PageHeader } from "@/components/ui/PageHeader";
import { Bone } from "@/components/ui/Skeleton";
import { api } from "@/lib/api";
import { firstName, formatDateTime, formatMoney } from "@/lib/format";
import { P } from "@/lib/permissions";

type MyOrder = { id: number; reference: string; visitorKey: string; mode: string; status: string; total: number; branchName: string; createdAt: string; lineCount: number };

/** A customer with an account: their orders, each opening its page. */
function CustomerHome() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  useEffect(() => {
    api<{ orders: MyOrder[] }>("/me/orders")
      .then((r) => setOrders(r.orders))
      .catch(() => setOrders([]));
  }, []);
  return (
    <>
      <PageHeader
        icon={LayoutDashboard}
        title={`Hello, ${firstName(user.fullName)}`}
        subtitle="Your orders, and where each one is."
        actions={
          <ButtonLink href="/order" icon={Store}>
            Order
          </ButtonLink>
        }
      />
      <Card className="p-6">
        <CardHeader icon={ReceiptText} title="Your orders" />
        {!orders ? (
          <div className="mt-4 space-y-3">
            {[0, 1, 2].map((i) => (
              <Bone key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <p className="mt-4 rounded-panel bg-subtle p-4 text-sm text-muted">You have not ordered while signed in yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {orders.map((o) => (
              <li key={o.id}>
                <Link href={`/o/${o.visitorKey}`} className="flex items-center gap-3 py-3 hover:text-brand-strong">
                  <IconCircle icon={ReceiptText} size="lg" tone="brand" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">
                      {o.branchName} · <span className="font-mono">{o.reference}</span>
                    </span>
                    <span className="block text-xs text-muted">
                      {formatDateTime(o.createdAt)} · {o.lineCount} line{o.lineCount === 1 ? "" : "s"} · {formatMoney(o.total, "RWF")}
                    </span>
                  </span>
                  <ChevronRight className="size-4 text-faint" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** Staff: the orders board and the setup pages come in the next steps of the build. */
function StaffHome() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader icon={LayoutDashboard} title={`Hello, ${firstName(user.fullName)}`} subtitle={user.branchName ? `${user.branchName}` : "Head office"} />
      <p className="rounded-card bg-surface p-6 text-sm text-muted shadow-card">The orders board, the menu and the branches arrive here next. Your pages are in the menu on the left.</p>
    </>
  );
}

export default function DashboardPage() {
  const { can } = useAuth();
  return can(P.PLACE_ORDERS) ? <CustomerHome /> : <StaffHome />;
}
