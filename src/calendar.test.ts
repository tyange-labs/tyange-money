import { describe, expect, it } from "vitest";
import type { Plan, Spend } from "@/api/types";
import { calendarEntries, gridRange, groupEntries, layerOfItem, layerTotals, monthGrid, shiftMonth } from "@/lib/calendar";

// 금액은 모두 테스트용 가짜 값이다.
const plan: Plan = {
  cycle_start_day: 10, allowance_target: 0, kept: 0, holding: 0,
  items: [
    { date: "2026-12-10", title: "월급", amount: 1_000_000, kind: "income", repeat: "monthly" },
    { date: "2026-12-10", title: "대출 원리금", amount: 200_000, kind: "info", repeat: "monthly" },
    { date: "2026-12-15", title: "A카드 대금", amount: 300_000, kind: "expense" },
    { date: "2026-12-21", title: "보험료", amount: 60_000, kind: "expense", repeat: "monthly" },
  ],
};
const sp = (id: number, at: string, amount: number): Spend => ({ spend_id: id, spent_at: at, merchant: "m", amount, card: "c", category: "x" });

describe("calendar", () => {
  it("월 격자는 일요일 시작 주 단위이고 앞뒤 달을 채운다", () => {
    const w = monthGrid("2026-12");
    expect(w[0]![0]).toBe("2026-11-29");
    expect(w[w.length - 1]![6]).toBe("2027-01-02");
    expect(w.every((r) => r.length === 7)).toBe(true);
    expect(gridRange("2026-12")).toEqual({ from: "2026-11-29", to: "2027-01-03" });
  });
  it("달 이동은 연도를 넘긴다", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });
  it("일정을 층으로 나눈다", () => {
    expect(layerOfItem({ kind: "income", title: "x" })).toBe("income");
    expect(layerOfItem({ kind: "info", title: "x" })).toBe("loan");
    expect(layerOfItem({ kind: "expense", title: "B카드 대금" })).toBe("card");
    expect(layerOfItem({ kind: "expense", title: "보험료" })).toBe("fixed");
  });
  it("지출은 날짜별 한 건으로 묶고 일정은 반복을 펼치며 원리금도 금액이 보인다", () => {
    const e = calendarEntries(plan, [sp(1, "2026-12-03T10:00:00+09:00", 3000), sp(2, "2026-12-03T12:00:00+09:00", 4000)], "2026-11-29", "2027-01-03", "2026-12-08");
    expect(e.find((x) => x.layer === "spend")).toMatchObject({ date: "2026-12-03", title: "지출 2건", amount: 7000, planned: false });
    expect(e.filter((x) => x.layer === "income").map((x) => x.date)).toEqual(["2026-12-10", "2027-01-01".replace("01-01", "01-10")].slice(0, 1));
    expect(e.find((x) => x.layer === "loan")).toMatchObject({ amount: 200_000, planned: true });
    expect(e.find((x) => x.layer === "card")?.amount).toBe(300_000);
  });
  it("지난 날과 오늘의 지출은 날짜별 합계로 넣고 앞으로의 지출은 넣지 않는다", () => {
    const sp2 = [sp(1, "2026-12-07T10:00:00+09:00", 3000), sp(2, "2026-12-07T21:00:00+09:00", 4000), sp(3, "2026-12-08T09:00:00+09:00", 9000), sp(4, "2026-12-09T09:00:00+09:00", 5000)];
    const e = calendarEntries(null, sp2, "2026-11-29", "2027-01-03", "2026-12-08").filter((x) => x.layer === "spend");
    expect(e.map((x) => [x.date, x.amount, x.title])).toEqual([["2026-12-07", 7000, "지출 2건"], ["2026-12-08", 9000, "지출 1건"]]);
  });
  it("끈 층은 빠지고 합계가 맞다", () => {
    const e = calendarEntries(plan, [sp(1, "2026-12-10T09:00:00+09:00", 10000)], "2026-11-29", "2027-01-03", "2026-12-11");
    const on = { spend: true, income: true, loan: false, fixed: true, card: true };
    const g = groupEntries(e, on);
    expect(g.get("2026-12-10")!.map((x) => x.layer).sort()).toEqual(["income", "spend"]);
    expect(layerTotals(e, "2026-12").loan).toBe(200_000);
  });
  it("취소가 더 큰 날은 환불로 표시한다", () => {
    const e = calendarEntries(null, [sp(1, "2026-12-03T10:00:00+09:00", 3000), sp(2, "2026-12-03T11:00:00+09:00", -5000)], "2026-12-01", "2026-12-31", "2026-12-08");
    expect(e[0]).toMatchObject({ amount: 2000, refund: true });
  });
});

describe("calendar layer override", () => {
  it("일정이 층을 지정하면 종류·제목보다 우선한다", () => {
    expect(layerOfItem({ kind: "info", title: "통신", layer: "fixed" })).toBe("fixed");
    expect(layerOfItem({ kind: "info", title: "통신", layer: null })).toBe("loan");
    const p: Plan = { cycle_start_day: 10, allowance_target: 0, kept: 0, holding: 0, items: [{ date: "2026-12-13", title: "통신", amount: 1000, kind: "info", repeat: "monthly", layer: "fixed" }] };
    const e = calendarEntries(p, [], "2026-12-01", "2027-01-01", "2026-12-08");
    expect(e.map((x) => [x.layer, x.amount])).toEqual([["fixed", 1000]]);
  });
});

describe("calendar in_card", () => {
  it("카드대금 안에 든 항목은 캘린더에서 숨기고 층 합계에도 넣지 않는다", () => {
    const p: Plan = { cycle_start_day: 10, allowance_target: 0, kept: 0, holding: 0, items: [
      { date: "2026-12-15", title: "A카드 대금", amount: 300_000, kind: "expense", repeat: "monthly" },
      { date: "2026-12-15", title: "A 할부", amount: 100_000, kind: "info", repeat: "monthly", layer: "fixed", in_card: true },
      { date: "2026-12-20", title: "보험료", amount: 60_000, kind: "info", repeat: "monthly", layer: "fixed" },
    ] };
    const e = calendarEntries(p, [], "2026-12-01", "2027-01-01", "2026-12-10");
    expect(e.map((x) => x.title).sort()).toEqual(["A카드 대금", "보험료"]);
    expect(layerTotals(e, "2026-12").fixed).toBe(60_000);
  });
});
