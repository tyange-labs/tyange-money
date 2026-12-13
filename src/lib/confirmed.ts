import { getChecklist } from "@/api/spend";
import type { CheckItem, Plan } from "@/api/types";
import { addDays } from "@/lib/cycle";
import { usePermissions } from "@/stores/permissions";

/** 납부 확인이 끝난 회차 키 모음(`제목|일정 날짜`). */
export const confirmedKeys = (items: CheckItem[]): Set<string> => new Set(items.filter((i) => i.confirmed).map((i) => i.key));

/**
 * 계획의 기간 안에서 확인된 회차를 출납 체크리스트에서 받아 온다. 권한이 없거나 못 받으면 빈 모음 — 그러면 체크 대상 일정은 확인 전(앞으로 나갈 돈)으로 계산된다.
 * 이 모음이 잔액 계산(`balanceSeries`)에 들어간다.
 */
export async function fetchConfirmed(plan: Plan | null): Promise<Set<string>> {
  if (!plan?.period_start || !plan.period_end || !usePermissions().can("checklist:read")) return new Set();
  try {
    return confirmedKeys((await getChecklist(addDays(plan.period_start, -10), addDays(plan.period_end, 10))).items);
  } catch {
    return new Set();
  }
}

/** 확인된 회차 + 이 화면에서 납부 확인을 바꿀 수 있는지(단일 체크 방식·승인 권한). */
export async function fetchConfirmedState(plan: Plan | null): Promise<{ keys: Set<string>; canApprove: boolean }> {
  const perms = usePermissions();
  if (!plan?.period_start || !plan.period_end || !perms.can("checklist:read")) return { keys: new Set(), canApprove: false };
  try {
    const c = await getChecklist(addDays(plan.period_start, -10), addDays(plan.period_end, 10));
    return { keys: confirmedKeys(c.items), canApprove: !!c.can_approve && !!c.simple && perms.can("checklist:approve") };
  } catch {
    return { keys: new Set(), canApprove: false };
  }
}
