import { computed, ref, shallowRef } from "vue";
import { getPlan, getSpendable, getSpends } from "@/api/spend";
import type { Plan, Spend, Spendable } from "@/api/types";
import { fetchConfirmed } from "@/lib/confirmed";
import { balanceSeries, categoryTotals, dayTotal, targetGap, daily, weekly, inPeriod, lowPoint, total, upcoming, weekTotal } from "@/lib/aggregate";
import { usePermissions } from "@/stores/permissions";
import { daysBetween, kstDate, periodOf, weekStartOf } from "@/lib/cycle";

const todayOf = (now: Date) => { const t = kstDate(now); return `${t.y}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`; };

/** 대시보드 한 화면의 데이터와 파생 값. 계산은 `lib/aggregate.ts`, 이 파일은 불러오기와 묶기만 한다. */
export function useDashboard(clock: () => Date = () => new Date()) {
  /** 지출 보기 단위: 기본은 일별 */
  const unit = ref<"day" | "week">("day");
  const loading = ref(true);
  const error = ref<string | null>(null);
  const spends = shallowRef<Spend[]>([]);
  const plan = shallowRef<Plan | null>(null);
  /** 납부 확인이 끝난 회차 키(체크 대상 일정). 잔액 계산에 쓴다. */
  const confirmed = shallowRef<Set<string>>(new Set());
  /** 쓸 수 있는 돈(필수 보호 + 재량 한 숫자). 재량 한 숫자가 정해져 있을 때만 값이 있다. */
  const spendable = shallowRef<Spendable | null>(null);

  const now = () => clock();
  const period = computed(() => periodOf(plan.value, now()));
  const today = computed(() => todayOf(now()));

  async function load() {
    loading.value = true;
    error.value = null;
    try {
      const perms = usePermissions();
      // 계획은 주기 길이를 정하므로 먼저 받되, 쓸 수 있는 돈(계획과 무관한 요청)은 같이 보낸다 — 순서대로 기다리면 왕복이 하나 더 든다.
      const spendableReq = perms.can("kpi:read") ? getSpendable().catch(() => null) : Promise.resolve(null);
      plan.value = await getPlan().catch(() => null);
      confirmed.value = await fetchConfirmed(plan.value);
      // 결제 데이터 권한이 하나도 없는 키(캘린더 원리금만 등)는 결제를 받지 않는다.
      const canSpends = ["kpi:read", "analysis:read", "payments:read", "calendar:spend"].some(perms.can);
      spends.value = canSpends ? await getSpends(period.value) : [];
      const sp = await spendableReq;
      spendable.value = sp && sp.flex_budget !== null ? sp : null;
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  }

  const inRange = computed(() => inPeriod(spends.value, period.value));
  const used = computed(() => total(inRange.value));
  const categories = computed(() => categoryTotals(inRange.value));
  const days = computed(() => daily(inRange.value, period.value, today.value));
  const weeks = computed(() => weekly(inRange.value, period.value, today.value));
  const chartRows = computed(() => (unit.value === "week" ? weeks.value : days.value));
  const todaySpent = computed(() => dayTotal(spends.value, today.value));
  const week = computed(() => weekTotal(spends.value, weekStartOf(now())));
  /** 기간 안의 결제 전부(최신순) */
  const payments = computed(() => [...inRange.value].sort((a, b) => b.spent_at.localeCompare(a.spent_at)));
  const series = computed(() => (plan.value ? balanceSeries(plan.value, inRange.value, period.value, today.value, confirmed.value) : []));
  /** 기간 끝의 예상 잔액 */
  const endBalance = computed(() => (series.value.length ? series.value[series.value.length - 1]!.balance : null));
  /** 앞으로 가장 낮아지는 지점(= 그만큼은 안전하게 쓸 수 있는 돈의 상한) */
  /** 오늘 끝의 잔액(기간이 아직 시작 전이면 첫날, 이미 끝났으면 마지막 날) */
  const nowBalance = computed(() => {
    const s = series.value;
    if (!s.length) return null;
    const upto = s.filter((b) => b.day <= today.value);
    return (upto.length ? upto[upto.length - 1]! : s[0]!).balance;
  });
  /** 목표 잔액(0이면 정하지 않음) */
  const target = computed(() => (plan.value && plan.value.allowance_target > 0 ? plan.value.allowance_target : null));
  const gap = computed(() => (endBalance.value !== null && target.value !== null ? targetGap(endBalance.value, target.value) : null));
  const low = computed(() => lowPoint(series.value, today.value));
  const comingUp = computed(() => (plan.value ? upcoming(plan.value, today.value) : []));
  const nextExpense = computed(() => comingUp.value.find((i) => i.kind === "expense") ?? null);
  const dday = computed(() => (nextExpense.value ? daysBetween(today.value, nextExpense.value.date) : null));

  return { loading, error, plan, spendable, period, load, used, categories, days, weeks, chartRows, unit, todaySpent, week, payments, series, nowBalance, endBalance, target, gap, low, comingUp, nextExpense, dday, today };
}
