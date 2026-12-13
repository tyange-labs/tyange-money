import { describe, expect, it } from "vitest";
import type { Plan, Spend } from "@/api/types";
import { balanceSeries } from "@/lib/aggregate";
import { customPeriod } from "@/lib/cycle";
import { buildLedger, spendTag } from "@/lib/ledger";

// 금액·이름은 모두 지어낸 값이다.
const spend = (id: number, at: string, amount: number, merchant = "가게", card = "체크카드"): Spend => ({ spend_id: id, spent_at: `${at}+09:00`, merchant, amount, card, category: "가 편의점" });
const plan = (): Plan => ({
  cycle_start_day: 10, allowance_target: 0, kept: 500_000, holding: 0, period_start: "2026-12-10", period_end: "2027-01-09", balance_at: "2026-12-10T08:00:00+09:00",
  items: [
    { date: "2026-12-10", title: "센 날 수입", amount: 999, kind: "income" },
    { date: "2026-12-20", title: "보험", amount: -60_000, kind: "expense", repeat: "monthly", checklist: true },
    { date: "2026-12-26", title: "회비", amount: -1_000, kind: "expense", repeat: "monthly" },
    { date: "2026-12-22", title: "수입", amount: 100_000, kind: "income" },
    { date: "2026-12-25", title: "알림", amount: 50_000, kind: "info" },
  ],
});
const spends = [spend(1, "2026-12-09T20:00:00", 9_000), spend(2, "2026-12-10T07:00:00", 7_000), spend(3, "2026-12-11T09:15:00", 4_000, "가 편의점"), spend(4, "2026-12-12T10:01:00", 20_000, "가 병원")];
const p = customPeriod("2026-12-10", "2027-01-09");

describe("buildLedger (통장 거래내역)", () => {
  it("센 시각 이후의 결제만, 최신순으로 잔액과 함께 보인다", () => {
    const l = buildLedger({ plan: plan(), spends, confirmed: new Set(), today: "2026-12-13" });
    expect(l.history.map((r) => [r.title, r.amount, r.balance])).toEqual([
      ["가 병원", -20_000, 500_000 - 4_000 - 20_000],
      ["가 편의점", -4_000, 500_000 - 4_000],
    ]);
    expect(l.now).toBe(500_000 - 4_000 - 20_000);
  });
  it("체크 대상 지출은 확인 전에는 예정(날짜가 지났으면 확인 필요), 확인하면 납부로 옮겨진다", () => {
    const before = buildLedger({ plan: plan(), spends, confirmed: new Set(), today: "2026-12-21" });
    const due = before.upcoming.find((r) => r.title === "보험")!;
    expect([due.state, due.tag, due.day]).toEqual(["due", "확인 필요", "2026-12-22"]); // 날짜(12/20)가 지났으면 내일로 밀린다
    expect(before.history.some((r) => r.title === "보험")).toBe(false);
    const after = buildLedger({ plan: plan(), spends, confirmed: new Set(["보험|2026-12-20"]), today: "2026-12-21" });
    expect(after.history.find((r) => r.title === "보험")).toMatchObject({ state: "paid", tag: "납부", amount: -60_000 });
    expect(after.upcoming.some((r) => r.title === "보험")).toBe(false);
    expect(after.now).toBe(before.now - 60_000);
    expect(after.end).toBe(before.end); // 옮길 뿐, 기간 끝 잔액은 같다
  });
  it("알림 전용 일정과 센 날까지의 일정은 나오지 않는다", () => {
    const l = buildLedger({ plan: plan(), spends: [], confirmed: new Set(), today: "2026-12-13" });
    const titles = [...l.history, ...l.upcoming].map((r) => r.title);
    expect(titles).not.toContain("알림");
    expect(titles).not.toContain("센 날 수입");
  });
  it("불변식: 지금·기간 끝 잔액이 balanceSeries와 같다(확인 전·후, 여러 날짜)", () => {
    for (const confirmed of [new Set<string>(), new Set(["보험|2026-12-20"])]) {
      for (const today of ["2026-12-13", "2026-12-21", "2026-12-27"]) {
        const l = buildLedger({ plan: plan(), spends, confirmed, today });
        const s = balanceSeries(plan(), spends, p, today, confirmed);
        expect(l.now, `now ${today} ${confirmed.size}`).toBe(s.find((b) => b.day === today)!.balance);
        expect(l.end, `end ${today} ${confirmed.size}`).toBe(s[s.length - 1]!.balance);
      }
    }
  });
  it("꼬리표: 체크카드·카카오페이·그 밖은 카테고리", () => {
    expect(spendTag(spend(1, "2026-12-11T09:00:00", 1, "x", "카카오뱅크 체크카드(1234)"))).toBe("체크카드");
    expect(spendTag(spend(1, "2026-12-11T09:00:00", 1, "x", "카카오페이"))).toBe("카카오페이");
    expect(spendTag({ ...spend(1, "2026-12-11T09:00:00", 1, "x", ""), card: "" })).toBe("가 편의점");
  });
});
