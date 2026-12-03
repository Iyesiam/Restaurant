"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useBranchList } from "@/components/branches/useBranchList";
import { P } from "@/lib/permissions";

const KEY = "servia:staff-branch";

/**
 * Which branch's orders a page shows. Branch staff always see their own
 * branch; head office picks one, or every branch (null), remembered on this
 * device across the board, the kitchen and the deliveries.
 */
export function useBranchScope() {
  const { user, can } = useAuth();
  const headOffice = can(P.MANAGE_ORDERS);
  const branches = useBranchList();
  const [picked, setPicked] = useState<number | null>(null);
  const [ready, setReady] = useState(!headOffice);

  useEffect(() => {
    if (!headOffice) return;
    const saved = Number(localStorage.getItem(KEY));
    setPicked(Number.isInteger(saved) && saved > 0 ? saved : null);
    setReady(true);
  }, [headOffice]);

  // a remembered branch that no longer exists falls back to every branch
  useEffect(() => {
    if (headOffice && picked && branches.length && !branches.some((b) => b.id === picked)) setPicked(null);
  }, [headOffice, picked, branches]);

  const setBranchId = (id: number | null) => {
    setPicked(id);
    if (id) localStorage.setItem(KEY, String(id));
    else localStorage.removeItem(KEY);
  };

  const branchId = headOffice ? picked : user.branchId;
  const branchName = headOffice ? (branches.find((b) => b.id === picked)?.name ?? null) : user.branchName;
  return { headOffice, branches, branchId, branchName, setBranchId, ready, noBranch: !headOffice && !user.branchId };
}
