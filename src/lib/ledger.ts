import type { Plan, Spend } from "@/api/types";
import { dayOf, occurrences } from "@/lib/aggregate";
import { addDays, customPeriod, periodOf } from "@/lib/cycle";

/**
 * 통장 거래내역처럼 보이는 한 줄: 이름, 시각·태그, 부호 있는 금액(지출 −, 입금 +), 그 줄 뒤의 잔액.
 * 잔액 규칙은 `balanceSeries`(화면)·서버 `plan_view_from`과 같다 — 그래서 지금 잔액·기간 끝 잔액이 대시보드·예산 화면과 일치한다.
 */
export interface LedgerRow {
  id: string;
  /** 표시 날짜. 예정은 실제로 나갈 것으로 보는 날(확인 전에 날짜가 지났으면 내일). */
  day: string;
  /** 결제 시각(HH:MM). 일정은 없다. */
  time: string | null;
  title: string;
  /** `#`로 보이는 꼬리표: 카드 이름·예정·납부·수입·일정·확인 필요 */
  tag: string;
  /** 지출 −, 입금 + */
  amount: number;
  /** 이 줄이 반영된 뒤의 잔액 */
  balance: number;
  state: "spent" | "paid" | "income" | "planned" | "upcoming" | "due";
  /** 납부 확인을 할 수 있는 회차 키(체크 대상 일정) */
  confirmKey?: string;
  confirmed?: boolean;
}

export interface Ledger {
  /** 앞으로(확인 전 포함) 일어날 것, 날짜 오름차순 */
  upcoming: LedgerRow[];
  /** 지나간 것, 최신순 */
  history: LedgerRow[];
  /** 지금 남은 돈 = 기록의 마지막 잔액 */
  now: number;
  /** 기간 끝 잔액 = 예정까지 모두 반영한 마지막 잔액 */
  end: number;
  /** 센 금액과 센 시각(없으면 null) */
  anchor: { at: string; kept: number } | null;
}

const hhmm = (iso: string): string => iso.slice(11, 16);

/** 카드 이름을 꼬리표로: `카카오뱅크 체크카드(1234)` → `체크카드`, `카카오페이` 그대로, 그 밖은 카테고리 */
export function spendTag(s: Spend): string {
  const c = s.card ?? "";
  if (c.includes("체크")) return "체크카드";
  if (c.includes("카카오페이")) return "카카오페이";
  if (c.includes("신용") || c.includes("카드")) return "카드";
  return s.category || "결제";
}

export function buildLedger(input: { plan: Plan; spends: Spend[]; confirmed: ReadonlySet<string>; today: string }): Ledger {
  const { plan, spends, confirmed, today } = input;
  const p = plan.period_start && plan.period_end ? customPeriod(plan.period_start, plan.period_end) : periodOf(plan, new Date(`${today}T03:00:00Z`));
  const anchorAt = plan.balance_at ?? null;
  const anchorDay = anchorAt ? anchorAt.slice(0, 10) : null;
  const tomorrow = addDays(today, 1);
  const lastDay = addDays(p.endExclusive, -1);

  type Ev = { id: string; day: string; time: string | null; title: string; tag: string; amount: number; state: LedgerRow["state"]; confirmKey?: string; confirmed?: boolean };
  const realized: Ev[] = [];
  const upcoming: Ev[] = [];

  for (const s of spends) {
    if (dayOf(s) < p.start || dayOf(s) >= p.endExclusive) continue;
    if (anchorAt && anchorDay && !(dayOf(s) > anchorDay || (dayOf(s) === anchorDay && s.spent_at > anchorAt))) continue; // 센 시각 이전은 이미 잔액에 반영됐다
    realized.push({ id: `s${s.spend_id}`, day: dayOf(s), time: hhmm(s.spent_at), title: s.merchant, tag: spendTag(s), amount: -s.amount, state: "spent" });
  }

  for (const o of occurrences(plan, p.start, p.endExclusive)) {
    if (o.amount === 0) continue; // 알림 전용은 잔액과 무관하다
    if (anchorDay && o.date <= anchorDay) continue;
    const id = `o${o.title}|${o.date}`;
    if (o.key && confirmed.has(o.key)) {
      let day = o.date < today ? o.date : today;
      if (anchorDay && day < anchorDay) day = anchorDay;
      realized.push({ id, day, time: null, title: o.title, tag: "납부", amount: o.amount, state: "paid", confirmKey: o.key, confirmed: true });
    } else if (o.key) {
      const eff = o.date > tomorrow ? o.date : tomorrow;
      upcoming.push({ id, day: eff > lastDay ? lastDay : eff, time: null, title: o.title, tag: o.date < today ? "확인 필요" : "예정", amount: o.amount, state: o.date < today ? "due" : "upcoming", confirmKey: o.key, confirmed: false });
    } else if (o.date <= today) {
      realized.push({ id, day: o.date, time: null, title: o.title, tag: o.amount > 0 ? "수입" : "일정", amount: o.amount, state: o.amount > 0 ? "income" : "planned" });
    } else {
      upcoming.push({ id, day: o.date, time: null, title: o.title, tag: "예정", amount: o.amount, state: "upcoming" });
    }
  }

  const order = (a: Ev, b: Ev) => a.day.localeCompare(b.day) || (a.time ?? "99:99").localeCompare(b.time ?? "99:99") || a.id.localeCompare(b.id);
  realized.sort(order);
  upcoming.sort(order);
  let balance = plan.kept;
  const withBalance = (e: Ev): LedgerRow => ({ ...e, balance: (balance += e.amount) });
  const history = realized.map(withBalance);
  const now = balance;
  const future = upcoming.map(withBalance);
  return { upcoming: future, history: history.reverse(), now, end: balance, anchor: anchorAt ? { at: anchorAt, kept: plan.kept } : null };
}
