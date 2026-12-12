import type { Plan, PlanItem, Spend } from "@/api/types";
import { addDays, daysBetween, eachDay, mondayOf, type Period } from "@/lib/cycle";

/** spent_at(KST ISO)의 날짜 부분 */
export const dayOf = (s: Spend): string => s.spent_at.slice(0, 10);

/** 기간 안의 결제만(끝 날짜는 포함하지 않음) */
export const inPeriod = (spends: Spend[], p: Period): Spend[] =>
  spends.filter((s) => dayOf(s) >= p.start && dayOf(s) < p.endExclusive);

export const total = (spends: Spend[]): number => spends.reduce((sum, s) => sum + s.amount, 0);

export interface CategoryTotal {
  category: string;
  /** 기간 안의 합계 */
  used: number;
  count: number;
  /** 전체 지출에서 차지하는 비율(%, 정수 반올림). 전체가 0이면 0 */
  share: number;
}

/** 기간 안의 카테고리별 총 소비금액(많이 쓴 순). 쓰지 않은 카테고리는 넣지 않는다. */
export function categoryTotals(spends: Spend[]): CategoryTotal[] {
  const sums = new Map<string, { used: number; count: number }>();
  for (const s of spends) {
    const cur = sums.get(s.category) ?? { used: 0, count: 0 };
    sums.set(s.category, { used: cur.used + s.amount, count: cur.count + 1 });
  }
  // 취소(음수)가 상쇄해 순지출이 0 이하가 된 카테고리는 도넛에 그릴 수 없으니 뺀다.
  for (const [category, v] of sums) if (v.used <= 0) sums.delete(category);
  const all = [...sums.values()].reduce((n, v) => n + v.used, 0);
  return [...sums.entries()]
    .map(([category, v]) => ({ category, used: v.used, count: v.count, share: all > 0 ? Math.round((v.used / all) * 100) : 0 }))
    .sort((a, b) => b.used - a.used || a.category.localeCompare(b.category, "ko"));
}

export interface DayRow {
  day: string; // YYYY-MM-DD
  amount: number;
}

/** 기간의 모든 날(오늘까지)을 0원 포함해서 채운 일별 합계 */
export function daily(spends: Spend[], p: Period, today: string): DayRow[] {
  const last = today < p.endExclusive ? today : p.endExclusive;
  const upto = daysBetween(p.start, last) + (today < p.endExclusive ? 1 : 0);
  const days = eachDay(p.start, p.endExclusive).slice(0, Math.max(0, upto));
  const sums = new Map<string, number>();
  for (const s of spends) sums.set(dayOf(s), (sums.get(dayOf(s)) ?? 0) + s.amount);
  return days.map((day) => ({ day, amount: sums.get(day) ?? 0 }));
}

/** 이번 주(월~) 합계. `weekStart` 이후 결제 */
export const weekTotal = (spends: Spend[], weekStart: string): number => total(spends.filter((s) => dayOf(s) >= weekStart));

export interface Occurrence {
  date: string;
  title: string;
  /** 지출은 음수, 입금은 양수, 알림은 0으로 맞춘 부호 있는 금액 */
  amount: number;
  kind: PlanItem["kind"];
  repeat: boolean;
  /** 부호 없는 금액(알림 일정도 금액을 그대로) */
  face: number;
  /** 일정이 지정한 캘린더 층(표시 전용) */
  layer?: PlanItem["layer"];
  /** 카드대금 안에 이미 들어 있는 항목(캘린더에서는 숨긴다) */
  inCard?: boolean;
  /** 출납 체크 대상(`checklist`)인 지출·수입이면 그 회차의 키(`제목|일정 날짜`, 출납 체크리스트·서버와 같다). 납부 확인으로 잔액을 옮긴다. */
  key?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** 일정의 부호를 종류에 맞춘 금액: 지출 −, 입금 +, 알림 0(잔액에 영향 없음) */
const signedAmount = (i: PlanItem): number => (i.kind === "expense" ? -Math.abs(i.amount) : i.kind === "income" ? Math.abs(i.amount) : 0);

/**
 * 일정(반복 포함)을 `[from, to)` 안의 날짜별 발생으로 펼친다. 매월 반복은 `date`의 일(日)에 매달 생기고,
 * 그 일이 없는 짧은 달은 말일에 생긴다(예: 31일 → 2월 28일). `date` 이전에는 생기지 않는다.
 */
export function occurrences(plan: Plan, from: string, to: string): Occurrence[] {
  const out: Occurrence[] = [];
  for (const item of plan.items) {
    const base = { title: item.title, amount: signedAmount(item), kind: item.kind, face: Math.abs(item.amount), layer: item.layer ?? null, inCard: item.in_card === true || !!item.parent?.trim() };
    const keyed = item.checklist === true && base.amount !== 0;
    if (item.repeat !== "monthly") {
      if (item.date >= from && item.date < to) out.push({ ...base, date: item.date, repeat: false, ...(keyed ? { key: `${item.title}|${item.date}` } : {}) });
      continue;
    }
    const [y0, m0, d0] = item.date.split("-").map(Number) as [number, number, number];
    for (let k = 0, y = y0, m = m0; k < 600; k++) {
      const date = `${y}-${pad(m)}-${pad(Math.min(d0, lastDayOf(y, m)))}`;
      if (date >= to) break;
      if (date >= from && date >= item.date) out.push({ ...base, date, repeat: true, ...(keyed ? { key: `${item.title}|${date}` } : {}) });
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface BalancePoint {
  day: string;
  /** 그날 끝의 예상 잔액 */
  balance: number;
  /** 오늘까지(실제 결제가 반영된 구간)면 true, 이후(예정만 반영)면 false */
  actual: boolean;
}

/**
 * 기간의 날짜별 예상 잔액.
 * - `plan.balance_at`이 있으면 `plan.kept`는 그 시각의 잔액이다. 그날부터 그리고, 그 시각 이후의 결제와 그 다음 날부터의 일정만 반영한다.
 * - 없으면 `plan.kept`는 기간 시작 때 가진 돈이고, 기간 전체의 결제·일정을 반영한다.
 * 오늘 이후는 결제가 없으니 일정만 반영된다.
 * 출납 체크 대상 일정(`checklist`인 지출·수입)은 날짜가 아니라 **납부 확인**(`confirmed`: 회차 키 모음)으로 움직인다(서버 `plan_view_from`과 같은 규칙):
 * 확인 전에는 날짜가 지났어도 "앞으로 나갈 돈"(내일 이후), 확인하면 "나간 돈"(날짜, 날짜가 아직 안 왔으면 오늘)이 되어 지금 남은 돈에서 빠진다. 기간 끝 예상 잔액은 같다.
 */
export function balanceSeries(plan: Plan, spends: Spend[], p: Period, today: string, confirmed: ReadonlySet<string> = new Set()): BalancePoint[] {
  const anchorAt = plan.balance_at ?? null;
  const anchorDay = anchorAt ? anchorAt.slice(0, 10) : null;
  const paid = new Map<string, number>();
  for (const s of spends) {
    if (anchorAt && anchorDay && !(dayOf(s) > anchorDay || (dayOf(s) === anchorDay && s.spent_at > anchorAt))) continue;
    paid.set(dayOf(s), (paid.get(dayOf(s)) ?? 0) + s.amount);
  }
  const planned = new Map<string, number>();
  const tomorrow = addDays(today, 1);
  const lastDay = addDays(p.endExclusive, -1);
  for (const o of occurrences(plan, p.start, p.endExclusive)) {
    if (anchorDay && o.date <= anchorDay) continue; // 센 날까지의 일정은 이미 잔액에 반영됐다고 본다
    if (o.key && confirmed.has(o.key)) {
      let day = o.date < today ? o.date : today;
      if (anchorDay && day < anchorDay) day = anchorDay;
      paid.set(day, (paid.get(day) ?? 0) - o.amount); // 지출(음수)은 쓴 돈이 되고, 수입은 쓴 돈에서 빠진다
    } else if (o.key) {
      const day = (o.date > tomorrow ? o.date : tomorrow) > lastDay ? lastDay : o.date > tomorrow ? o.date : tomorrow;
      planned.set(day, (planned.get(day) ?? 0) + o.amount);
    } else {
      planned.set(o.date, (planned.get(o.date) ?? 0) + o.amount);
    }
  }
  const days = eachDay(p.start, p.endExclusive).filter((d) => !anchorDay || d >= anchorDay);
  let balance = plan.kept;
  return days.map((day) => {
    balance += (planned.get(day) ?? 0) - (paid.get(day) ?? 0);
    return { day, balance, actual: day <= today };
  });
}

/** 오늘(이전이면 기간 첫날)부터 기간 끝까지 중 예상 잔액이 가장 낮은 날. 기간이 이미 끝났으면 마지막 날. */
export function lowPoint(series: BalancePoint[], today: string): BalancePoint | null {
  if (series.length === 0) return null;
  const ahead = series.filter((b) => b.day >= today);
  const pool = ahead.length > 0 ? ahead : [series[series.length - 1]!];
  return pool.reduce((lo, b) => (b.balance < lo.balance ? b : lo));
}

/** 앞으로 다가오는(오늘 이후 60일 안) 일정을 날짜순으로. 반복 일정은 다음 발생일로 나온다. */
export function upcoming(plan: Plan, today: string, count = 5): Occurrence[] {
  const end = new Date(Date.parse(`${today}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10);
  return occurrences(plan, today, end).slice(0, count);
}

/** 기간 끝 예상 잔액을 목표 잔액과 비교한다. 목표가 없으면(0 이하) `null`. */
export function targetGap(expected: number, target: number): { diff: number; reached: boolean } | null {
  if (!(target > 0)) return null;
  return { diff: expected - target, reached: expected >= target };
}

/** 그날의 지출 합계 */
export const dayTotal = (spends: Spend[], day: string): number => total(spends.filter((s) => dayOf(s) === day));

/**
 * 기간을 월요일 시작 주 단위로 묶은 합계(오늘이 속한 주까지, 0원 주도 채움). `day`는 그 주의 월요일.
 * `spends`는 이미 기간 안의 결제여야 한다. 기간이 월요일에 시작하지 않으면 첫 주는 기간 시작 이후만 센다.
 */
export function weekly(spends: Spend[], p: Period, today: string): DayRow[] {
  const lastDay = today < p.endExclusive ? today : addDays(p.endExclusive, -1);
  const rows: DayRow[] = [];
  for (let w = mondayOf(p.start); w <= lastDay; w = addDays(w, 7)) {
    const next = addDays(w, 7);
    rows.push({ day: w, amount: total(spends.filter((s) => dayOf(s) >= w && dayOf(s) < next)) });
  }
  return rows;
}

export interface PaymentFilter {
  /** 가맹점 이름에 들어 있는 글자(대소문자 무시). 비면 전부 */
  query: string;
  /** 카테고리. null이면 전부 */
  category: string | null;
}

/** 결제 목록 거르기(가맹점 검색 + 카테고리). 순서는 그대로 둔다. */
export function filterPayments(spends: Spend[], f: PaymentFilter): Spend[] {
  const q = f.query.trim().toLowerCase();
  return spends.filter((s) => (f.category === null || s.category === f.category) && (q === "" || s.merchant.toLowerCase().includes(q)));
}

export interface DayGroup {
  day: string; // YYYY-MM-DD
  total: number;
  items: Spend[];
}

/** 날짜별로 묶는다. 날짜는 최신순, 같은 날 안에서도 최신순(입력이 최신순이면 그대로 유지된다). */
export function groupByDay(spends: Spend[]): DayGroup[] {
  const groups = new Map<string, DayGroup>();
  for (const s of spends) {
    const day = dayOf(s);
    const g = groups.get(day) ?? { day, total: 0, items: [] };
    g.total += s.amount;
    g.items.push(s);
    groups.set(day, g);
  }
  return [...groups.values()].sort((a, b) => b.day.localeCompare(a.day));
}
