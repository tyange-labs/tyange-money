/** 소비 캘린더: 날짜 계산은 date-fns, 항목 모으기는 이 파일, 그리기는 CalendarPage. 모든 날짜는 'YYYY-MM-DD' 문자열. */
import { addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, parse, startOfMonth, startOfWeek } from "date-fns";
import type { Plan, PlanItem, Spend } from "@/api/types";
import { dayOf, occurrences } from "@/lib/aggregate";

export type LayerId = "spend" | "income" | "loan" | "fixed" | "card";

/** 표시 층. 색은 CSS 변수(`--cal-*`)로 라이트·다크 모두에서 읽히게 한다. */
export const LAYERS: { id: LayerId; label: string; color: string }[] = [
  { id: "spend", label: "지출", color: "var(--cal-spend)" },
  { id: "income", label: "수입", color: "var(--cal-income)" },
  { id: "loan", label: "원리금", color: "var(--cal-loan)" },
  { id: "fixed", label: "고정비용", color: "var(--cal-fixed)" },
  { id: "card", label: "카드대금", color: "var(--cal-card)" },
];

/** 캘린더 층 권한(`calendar:<층>`) 전부. 이 중 하나만 있어도 캘린더를 열 수 있다. */
export const CALENDAR_PERMS = LAYERS.map((l) => `calendar:${l.id}`);

/** 일정이 어느 층인지: 일정에 `layer`가 있으면 그것, 없으면 입금=수입, 알림 전용(info)=원리금, 제목에 '카드'가 있는 지출=카드대금, 나머지 지출=고정비용. */
export function layerOfItem(item: Pick<PlanItem, "kind" | "title" | "layer">): Exclude<LayerId, "spend"> {
  if (item.layer) return item.layer;
  if (item.kind === "income") return "income";
  if (item.kind === "info") return "loan";
  return /카드/.test(item.title) ? "card" : "fixed";
}

export interface CalEntry {
  date: string;
  layer: LayerId;
  title: string;
  /** 부호 없는 금액 */
  amount: number;
  /** 아직 일어나지 않은(계획의) 항목 */
  planned: boolean;
  /** 취소·환불이 섞여 합이 음수인 지출 */
  refund?: boolean;
}

const parseDay = (s: string) => parse(s, "yyyy-MM-dd", new Date(2000, 0, 1));
export const fmtDay = (d: Date) => format(d, "yyyy-MM-dd");

/** 'YYYY-MM' 월을 채우는 주(일요일 시작) 목록. 앞뒤 달의 날짜도 포함하며 4~6주. */
export function monthGrid(month: string): string[][] {
  const first = startOfMonth(parse(month, "yyyy-MM", new Date(2000, 0, 1)));
  const days = eachDayOfInterval({ start: startOfWeek(first), end: endOfWeek(endOfMonth(first)) }).map(fmtDay);
  const weeks: string[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

export const shiftMonth = (month: string, delta: number): string => format(addMonths(parse(month, "yyyy-MM", new Date(2000, 0, 1)), delta), "yyyy-MM");
export const monthTitle = (month: string): string => format(parse(month, "yyyy-MM", new Date(2000, 0, 1)), "yyyy년 M월");
export const monthOfDay = (day: string): string => day.slice(0, 7);
export const dayLabel = (day: string): string => `${format(parseDay(day), "M/d")}(${"일월화수목금토"[parseDay(day).getDay()]})`;

/** 한 달 그리드 범위 `[from, to)`: 첫 주 일요일부터 마지막 주 토요일 다음 날까지 */
export function gridRange(month: string): { from: string; to: string } {
  const w = monthGrid(month);
  const last = parseDay(w[w.length - 1]![6]!);
  return { from: w[0]![0]!, to: fmtDay(new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1)) };
}

/** 그 범위의 캘린더 항목: 날짜별 지출 합(일 1건) + 일정(반복 펼침). 오늘보다 뒤의 일정만 '예정'(오늘 것은 이미 일어난 것으로 본다). */
export function calendarEntries(plan: Plan | null, spends: Spend[], from: string, to: string, today: string): CalEntry[] {
  const out: CalEntry[] = [];
  const byDay = new Map<string, { sum: number; n: number }>();
  for (const s of spends) {
    const d = dayOf(s);
    if (d < from || d >= to || d > today) continue;
    const cur = byDay.get(d) ?? { sum: 0, n: 0 };
    byDay.set(d, { sum: cur.sum + s.amount, n: cur.n + 1 });
  }
  for (const [date, v] of byDay) {
    out.push({ date, layer: "spend", title: `지출 ${v.n}건`, amount: Math.abs(v.sum), planned: false, refund: v.sum < 0 || undefined });
  }
  if (plan) {
    for (const o of occurrences(plan, from, to)) {
      // 카드대금 안에 이미 들어 있는 항목(카드 할부 등)은 캘린더에서 숨긴다 — 카드대금과 겹쳐 두 번 보이고 층 합계가 이중으로 잡힌다.
      if (o.inCard) continue;
      out.push({ date: o.date, layer: layerOfItem(o), title: o.title, amount: o.face, planned: o.date > today });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.layer.localeCompare(b.layer));
}

/** 켜 둔 층의 항목만, 날짜별로 묶는다. */
export function groupEntries(entries: CalEntry[], on: Record<LayerId, boolean>): Map<string, CalEntry[]> {
  const m = new Map<string, CalEntry[]>();
  for (const e of entries) {
    if (!on[e.layer]) continue;
    const list = m.get(e.date);
    if (list) list.push(e);
    else m.set(e.date, [e]);
  }
  return m;
}

/** 층별 합계(그 달 날짜만). 칩에 보여 준다. */
export function layerTotals(entries: CalEntry[], month: string): Record<LayerId, number> {
  const t: Record<LayerId, number> = { spend: 0, income: 0, loan: 0, fixed: 0, card: 0 };
  for (const e of entries) if (monthOfDay(e.date) === month) t[e.layer] += e.layer === "spend" && e.refund ? -e.amount : e.amount;
  return t;
}
