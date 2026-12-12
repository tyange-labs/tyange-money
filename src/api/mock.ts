import type { Checklist, Notices, Recommendations, Spendable, ReportDetail, Limit, Plan, Spend } from "@/api/types";
import { cycleOf, eachDay, kstDate } from "@/lib/cycle";

/**
 * 서버 없이 화면을 볼 때 쓰는 **가짜** 데이터(`VITE_USE_MOCK=1`).
 * 실제 가계 수치는 저장소에 두지 않는다 — 여기 값은 모두 지어낸 것이다.
 */
const MERCHANTS: [string, string, number][] = [
  ["우리동네 편의점", "편의점", 3200], ["우리동네 편의점", "편의점", 5400], ["모카 카페", "카페", 4500], ["모카 카페", "카페", 3800],
  ["국수집", "외식", 9000], ["배달앱", "배달", 18000], ["약국", "의료", 3000], ["문구점", "미분류", 2500], ["빵집", "외식", 6200], ["편의점 24", "편의점", 2100],
];

export function mockSpends(now: Date): Spend[] {
  const p = cycleOf(now);
  const today = (() => { const t = kstDate(now); return `${t.y}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`; })();
  const out: Spend[] = [];
  let id = 1;
  for (const [i, day] of eachDay(p.start, p.endExclusive).entries()) {
    if (day > today) break;
    const count = i % 4 === 3 ? 0 : 1 + (i % 3); // 결정적: 하루 0~3건
    for (let k = 0; k < count; k++) {
      const [merchant, category, base] = MERCHANTS[(i * 3 + k * 7) % MERCHANTS.length]!;
      const hh = String(8 + k * 4).padStart(2, "0");
      out.push({ spend_id: id++, spent_at: `${day}T${hh}:${String((i * 7 + k * 13) % 60).padStart(2, "0")}:00+09:00`, merchant, amount: base + ((i * 131 + k * 17) % 5) * 100, card: "체크카드", category });
    }
  }
  // 취소 표시를 눈으로 확인하려고 가장 최근 결제 하나를 취소한 기록을 넣는다.
  const last = out[out.length - 1];
  if (last) out.push({ ...last, spend_id: id++, spent_at: last.spent_at.replace(/T\d\d:/, "T20:"), amount: -last.amount });
  return out.reverse();
}

export const mockLimits: Limit[] = [
  { category: "편의점", monthly_limit: 100000 }, { category: "카페", monthly_limit: 70000 }, { category: "외식", monthly_limit: 80000 },
  { category: "배달", monthly_limit: 100000 }, { category: "의료", monthly_limit: 50000 }, { category: "예비비", monthly_limit: 40000 },
];

export function mockPlan(now: Date): Plan {
  const t = kstDate(now);
  const day = (ahead: number) => new Date(Date.UTC(t.y, t.m - 1, t.d + ahead)).toISOString().slice(0, 10);
  return {
    cycle_start_day: 10, allowance_target: 400000, kept: 1_000_000, holding: 0, balance_at: `${day(0)}T00:00:00+09:00`,
    items: [
      { date: day(3), title: "월급", amount: 1_200_000, kind: "income", repeat: "monthly" },
      { date: day(8), title: "카드 결제", amount: -820_000, kind: "expense" },
      { date: day(2), title: "대출 원리금", amount: 300_000, kind: "info", repeat: "monthly" },
      { date: day(8), title: "가 할부", amount: 30_000, kind: "info", repeat: "monthly", layer: "fixed", parent: "카드 결제" },
      { date: day(8), title: "나 구독", amount: 12_000, kind: "info", repeat: "monthly", layer: "fixed", parent: "카드 결제" },
      { date: day(13), title: "보험료", amount: -50_000, kind: "expense", repeat: "monthly", checklist: true },
      { date: day(18), title: "후원금", amount: -1_000, kind: "expense" },
    ],
    period_start: day(-5), period_end: day(25), next_kept_note: "예시 데이터예요",
  };
}

// 체크리스트 목업: 나는 "나", 상대는 "상대". 금액·이름은 모두 지어낸 값이다.
const mockApproved = new Set<string>(["가 원리금|2026-12-01"]);
export function mockChecklist(from: string, to: string): Checklist {
  // 계획의 체크 대상 일정(보험료)도 한 회차로 넣는다 — 목 계획과 같은 날짜 규칙.
  const t = kstDate(new Date());
  const ins = new Date(Date.UTC(t.y, t.m - 1, t.d + 13)).toISOString().slice(0, 10);
  const all = [
    { key: `보험료|${ins}`, title: "보험료", amount: 50_000, day: ins },
    { key: "가 원리금|2026-12-01", title: "가 원리금", amount: 400_000, day: "2026-12-01" },
    { key: "나 원리금|2026-12-10", title: "나 원리금", amount: 200_000, day: "2026-12-10" },
    { key: "나 원리금 ②|2026-12-11", title: "나 원리금 ②", amount: 30_000, day: "2026-12-11" },
    { key: "다 이자|2026-12-14", title: "다 이자", amount: 230_000, day: "2026-12-14" },
  ].filter((i) => i.day >= from && i.day <= to);
  return {
    can_approve: true, me: null, simple: true,
    items: all.map((i) => {
      const checked = mockApproved.has(i.key);
      return { key: i.key, title: i.title, amount: i.amount, nominal: i.day, actual: i.day, pay_to: i.key.startsWith("다") || i.key.startsWith("보험") ? null : i.key.startsWith("나") ? "나은행 111-111" : "가은행 000-000", approvals: [], confirmed: checked, approved_by_me: checked };
    }),
  };
}
export function mockApprove(key: string, approve: boolean) { if (approve) mockApproved.add(key); else mockApproved.delete(key); return { key, approved: approve }; }

// 평가·예산 목업(전부 지어낸 값)
export const mockReports = (): ReportDetail[] => [
  { report_id: 2, cycle_start: "2026-11-10", cycle_end: "2026-12-09", title: "11/10~12/9 소비 평가", created_at: "2026-12-10T09:20:00+09:00",
    body: "## 한 줄 총평\n예산 안에서 무난했어요. 편의점만 한도에 가까웠어요.\n\n## 카테고리\n- **편의점** 98,000원 (한도의 98%) — 지난 주기보다 늘었어요.\n- **카페** 41,000원 — 평소 수준이에요.\n\n## 다음 주기에 해 볼 일\n1. 편의점은 주 2회 이하로 줄여 보기\n2. 큰 결제는 미리 계획에 넣기\n" },
  { report_id: 1, cycle_start: "2026-10-10", cycle_end: "2026-11-09", title: "10/10~11/9 소비 평가", created_at: "2026-11-10T09:20:00+09:00", body: "## 한 줄 총평\n처음 쓴 보고서예요(샘플)." },
];
export const mockRecommendations = (): Recommendations => ({
  window_start: "2026-09-11", window_end: "2026-12-09", covered_days: 90,
  items: [
    { category: "편의점", average_monthly: 128_000, suggested: 145_000, current_limit: 100_000 },
    { category: "카페", average_monthly: 39_000, suggested: 45_000, current_limit: 60_000 },
    { category: "택시", average_monthly: 21_000, suggested: 25_000, current_limit: 30_000 },
    { category: "교통", average_monthly: 0, suggested: 0, current_limit: 40_000 },
  ],
  reserve_suggested: 20_000, reserve_current: 40_000,
  essential: ["의료", "배달", "카페", "구독", "교통", "예비비"], flex_current: 150_000,
});
export const mockSpendable = (): Spendable => ({ flex_budget: 150_000, flex_spent: 20_000, flex_left: 130_000, essential_left: 140_000, safe: 900_000, cash_free: 760_000, spendable: 130_000, days_left: 20, per_day: 6_500 });
export const mockNotices = (): Notices => ({ report: { report_id: 2, title: "11/10~12/9 소비 평가", cycle_start: "2026-11-10", cycle_end: "2026-12-09" }, budget: true });
