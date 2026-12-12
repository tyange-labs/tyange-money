import { nextTick } from "vue";
import { describe, expect, it } from "vitest";
import type { Plan } from "@/api/types";
import { usePlanEditor } from "@/usePlanEditor";

// 금액은 모두 테스트용 가짜 값이다.
const plan = (): Plan => ({
  cycle_start_day: 10, allowance_target: 0, kept: 1000, holding: 0, period_start: "2026-12-10", period_end: "2027-01-09", balance_at: "2026-12-10T08:00:00+09:00",
  items: [
    { date: "2026-12-15", title: "A카드 대금", amount: -300_000, kind: "expense", repeat: "monthly" },
    { date: "2026-12-15", title: "A 할부", amount: 100_000, kind: "info", repeat: "monthly", layer: "fixed", parent: "A카드 대금" },
  ],
});

describe("usePlanEditor", () => {
  it("불러온 직후에는 바뀐 게 없고, 고치면 바뀐 것으로 본다", () => {
    const ed = usePlanEditor();
    ed.apply(plan());
    expect(ed.dirty.value).toBe(false);
    ed.plan.value.items[1]!.amount = 90_000;
    expect(ed.dirty.value).toBe(true);
  });
  it("카드대금 이름을 바꾸면 자식이 따라가고, 카드대금을 지우면 자식의 부모가 풀린다", () => {
    const ed = usePlanEditor();
    ed.apply(plan());
    const card = ed.plan.value.items[0]!;
    ed.rename(card, "B카드 대금");
    expect(ed.plan.value.items[1]!.parent).toBe("B카드 대금");
    ed.remove(ed.plan.value.items[0]!);
    expect(ed.plan.value.items).toHaveLength(1);
    expect(ed.plan.value.items[0]!.parent).toBeNull();
  });
  it("항목 추가는 그 항목(참조)을 돌려준다", () => {
    const ed = usePlanEditor();
    ed.apply(plan());
    const item = ed.add({ title: "새 항목", amount: 5, kind: "info" });
    expect(ed.plan.value.items.at(-1)).toBe(item);
    expect(ed.dirty.value).toBe(true);
  });
});

describe("usePlanEditor previewParts", () => {
  it("센 금액 + 센 날 이후 예정 수입 − 예정 지출로 구성되고 알림 항목은 빠진다", () => {
    const ed = usePlanEditor();
    ed.apply({
      cycle_start_day: 10, allowance_target: 0, kept: 500_000, holding: 0, period_start: "2026-12-10", period_end: "2027-01-09", balance_at: "2026-12-10T08:00:00+09:00",
      items: [
        { date: "2026-12-10", title: "센 날 수입", amount: 999, kind: "income" },
        { date: "2026-12-15", title: "A카드 대금", amount: -300_000, kind: "expense", repeat: "monthly" },
        { date: "2026-12-20", title: "보험료", amount: -60_000, kind: "expense" },
        { date: "2026-12-22", title: "수입", amount: 100_000, kind: "income" },
        { date: "2026-12-25", title: "알림", amount: 50_000, kind: "info" },
      ],
    });
    expect(ed.previewParts.value).toEqual({ kept: 500_000, income: 100_000, outflow: 360_000, paidFixed: 0, end: 240_000 });
  });
  it("체크 대상 지출은 확인 전엔 예정 지출, 확인하면 납부 확인(나간 돈)으로 옮겨지고 기간 끝 예상은 같다", () => {
    const ed = usePlanEditor();
    ed.apply({
      cycle_start_day: 10, allowance_target: 0, kept: 500_000, holding: 0, period_start: "2026-12-10", period_end: "2027-01-09", balance_at: "2026-12-10T08:00:00+09:00",
      items: [{ date: "2026-12-20", title: "보험료", amount: -60_000, kind: "expense", repeat: "monthly", checklist: true }],
    });
    const before = ed.previewParts.value!;
    expect([before.outflow, before.paidFixed, before.end]).toEqual([60_000, 0, 440_000]);
    ed.setConfirmed(new Set(["보험료|2026-12-20"]));
    const after = ed.previewParts.value!;
    expect([after.outflow, after.paidFixed, after.end]).toEqual([0, 60_000, 440_000]); // 옮길 뿐, 기간 끝 예상은 그대로
  });
});

describe("센 날의 수입과 지금 남은 돈", () => {
  const withIncome = (): Plan => ({ ...plan(), kept: 500_000, items: [...plan().items, { date: "2026-12-10", title: "용돈 가", amount: 400_000, kind: "income", repeat: null }, { date: "2026-12-20", title: "나 수입", amount: 100_000, kind: "income", repeat: null }] });
  it("센 날의 수입 금액을 고치면 지금 남은 돈이 같은 만큼 따라간다", async () => {
    const ed = usePlanEditor();
    ed.apply(withIncome());
    ed.plan.value.items[2]!.amount = 440_000;
    await nextTick();
    expect(ed.plan.value.kept).toBe(540_000);
    ed.plan.value.items[2]!.amount = 390_000;
    await nextTick();
    expect(ed.plan.value.kept).toBe(490_000);
  });
  it("앞으로 올 수입을 고쳐도 지금 남은 돈은 그대로다", async () => {
    const ed = usePlanEditor();
    ed.apply(withIncome());
    ed.plan.value.items[3]!.amount = 150_000;
    await nextTick();
    expect(ed.plan.value.kept).toBe(500_000);
  });
  it("따라간 것은 직접 고친 것과 달라서 기준 시각 표시가 그대로 남는다", async () => {
    const ed = usePlanEditor();
    ed.apply(withIncome());
    ed.plan.value.items[2]!.amount = 440_000;
    await nextTick();
    expect(ed.asOf.value).not.toBe("");
    ed.plan.value.kept = 123_000;
    expect(ed.asOf.value).toBe("");
  });
});
