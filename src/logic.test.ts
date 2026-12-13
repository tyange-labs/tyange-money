import { describe, expect, it } from "vitest";
import type { Plan, Spend } from "@/api/types";
import { balanceSeries, categoryTotals, dayTotal, filterPayments, groupByDay, targetGap, weekly, daily, inPeriod, lowPoint, occurrences, total, upcoming, weekTotal } from "@/lib/aggregate";
import { addDays, customPeriod, cycleOf, mondayOf, daysBetween, defaultRange, eachDay, monthOf, periodOf, weekStartOf } from "@/lib/cycle";
import { levelOf, percent, shortTime, signed, won } from "@/lib/format";

// KST 정오 근처의 UTC 시각 (12:00 KST = 03:00 UTC)
const at = (ymd: string) => new Date(`${ymd}T03:00:00Z`);

describe("cycleOf — 월급일(10일) 기준 주기", () => {
  it("10일 이후면 이번 달 10일 ~ 다음 달 9일", () => {
    const c = cycleOf(at("2026-12-15"));
    expect(c).toEqual({ start: "2026-12-10", endExclusive: "2027-01-10", label: "12/10 ~ 1/9" });
  });
  it("10일 이전이면 지난 달 10일부터", () => {
    const c = cycleOf(at("2026-12-07"));
    expect(c.start).toBe("2026-11-10");
    expect(c.endExclusive).toBe("2026-12-10");
    expect(c.label).toBe("11/10 ~ 12/9");
  });
  it("정확히 10일은 새 주기의 첫날", () => {
    expect(cycleOf(at("2026-12-10")).start).toBe("2026-12-10");
    expect(cycleOf(at("2026-12-09")).start).toBe("2026-11-10");
  });
  it("연말·연초를 넘긴다", () => {
    expect(cycleOf(at("2027-01-05"))).toMatchObject({ start: "2026-12-10", endExclusive: "2027-01-10" });
    expect(cycleOf(at("2026-01-03"))).toMatchObject({ start: "2025-12-10", endExclusive: "2026-01-10" });
  });
  it("UTC 날짜와 KST 날짜가 다른 시각은 KST로 본다", () => {
    // 2026-12-09 20:00 UTC = 2026-12-10 05:00 KST → 새 주기
    expect(cycleOf(new Date("2026-12-09T20:00:00Z")).start).toBe("2026-12-10");
  });
});

describe("monthOf·weekStartOf·eachDay", () => {
  it("달력 월", () => {
    expect(monthOf(at("2026-12-07"))).toEqual({ start: "2026-12-01", endExclusive: "2027-01-01", label: "12/1 ~ 12/31" });
  });
  it("주 시작은 월요일(2026-12-07이 월요일)", () => {
    expect(weekStartOf(at("2026-12-07"))).toBe("2026-12-07");
    expect(weekStartOf(at("2026-12-13"))).toBe("2026-12-07");
    expect(weekStartOf(at("2026-12-06"))).toBe("2026-11-30");
  });
  it("날짜 나열·일수", () => {
    expect(eachDay("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(daysBetween("2026-12-10", "2027-01-10")).toBe(31);
  });
});

const spend = (id: number, ymd: string, category: string, amount: number): Spend => ({
  spend_id: id, spent_at: `${ymd}T12:00:00+09:00`, merchant: "가게" + id, amount, card: "체크", category,
});

describe("aggregate", () => {
  const p = cycleOf(at("2026-12-15"));
  const spends = [
    spend(1, "2026-12-09", "카페", 9999), // 주기 밖(전날)
    spend(2, "2026-12-10", "편의점", 3000),
    spend(3, "2026-12-10", "카페", 2000),
    spend(4, "2026-12-12", "편의점", 5000),
    spend(5, "2026-12-12", "쇼핑", 7000),
    spend(6, "2027-01-10", "카페", 1), // 주기 밖(다음 주기 첫날)
  ];

  it("기간 경계: 시작일 포함, 끝 날짜 미포함", () => {
    const got = inPeriod(spends, p);
    expect(got.map((s) => s.spend_id)).toEqual([2, 3, 4, 5]);
    expect(total(got)).toBe(17000);
  });
  it("카테고리별 총 소비: 많이 쓴 순, 비율, 건수. 쓰지 않은 카테고리는 없다", () => {
    const rows = categoryTotals(inPeriod(spends, p));
    expect(rows.map((r) => [r.category, r.used, r.count])).toEqual([["편의점", 8000, 2], ["쇼핑", 7000, 1], ["카페", 2000, 1]]);
    expect(rows.map((r) => r.share)).toEqual([47, 41, 12]);
    expect(categoryTotals([])).toEqual([]);
  });
  it("일별: 오늘까지 0원 날도 채운다", () => {
    const d = daily(inPeriod(spends, p), p, "2026-12-12");
    expect(d.map((x) => x.day)).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(d.map((x) => x.amount)).toEqual([5000, 0, 12000]);
  });
  it("일별: 주기가 끝난 뒤 오늘이면 주기 전체", () => {
    expect(daily([], p, "2027-02-01")).toHaveLength(31);
  });
  it("이번 주 합계", () => {
    expect(weekTotal(spends, "2026-12-12")).toBe(7000 + 5000 + 1);
  });
});

describe("일정 펼치기·예상 잔액", () => {
  const plan: Plan = {
    cycle_start_day: 10, allowance_target: 0, kept: 1000, holding: 0,
    items: [
      { date: "2026-12-10", title: "월급", amount: 500, kind: "income", repeat: "monthly" },
      { date: "2026-12-15", title: "카드", amount: -300, kind: "expense" },
      { date: "2026-12-31", title: "원리금", amount: -100, kind: "expense", repeat: "monthly" },
      { date: "2026-12-20", title: "메모", amount: 0, kind: "info" },
    ],
  };
  const period = customPeriod("2026-12-10", "2027-02-28");

  it("매월 반복은 같은 일에 생기고 짧은 달은 말일로 당긴다", () => {
    const rep = occurrences(plan, "2026-12-01", "2027-03-01").filter((o) => o.title === "원리금").map((o) => o.date);
    expect(rep).toEqual(["2026-12-31", "2027-01-31", "2027-02-28"]);
  });
  it("반복 일정의 첫 발생일 이전에는 생기지 않고, 구간 밖은 뺀다", () => {
    expect(occurrences(plan, "2026-11-01", "2026-12-10").filter((o) => o.title === "월급")).toEqual([]);
    expect(occurrences(plan, "2027-01-01", "2027-01-31").map((o) => o.title)).toEqual(["월급"]);
  });
  it("지출은 −, 입금은 +, 알림은 0으로 부호를 맞춘다", () => {
    const o = occurrences({ ...plan, items: [{ date: "2026-12-15", title: "x", amount: 300, kind: "expense" }, { date: "2026-12-15", title: "y", amount: -50, kind: "income" }, plan.items[3]!] }, "2026-12-01", "2027-01-01");
    expect(o.map((x) => x.amount).sort((a, b) => a - b)).toEqual([-300, 0, 50]);
  });
  it("잔액 선: 시작 금액에서 결제를 빼고 일정(입금 포함)을 날짜에 반영한다", () => {
    const spends: Spend[] = [{ spend_id: 1, spent_at: "2026-12-12T10:00:00+09:00", merchant: "m", amount: 40, card: "", category: "x" }];
    const s = balanceSeries(plan, spends, customPeriod("2026-12-10", "2026-12-31"), "2026-12-12");
    const at12 = (d: string) => s.find((b) => b.day === d)!;
    expect(at12("2026-12-10").balance).toBe(1500); // 월급 +500
    expect(at12("2026-12-12").balance).toBe(1460); // 결제 −40
    expect(at12("2026-12-15").balance).toBe(1160); // 카드 −300
    expect(at12("2026-12-31").balance).toBe(1060); // 원리금 −100
    expect(at12("2026-12-12").actual).toBe(true);
    expect(at12("2026-12-13").actual).toBe(false);
  });
  it("지금 남은 돈(balance_at) 기준: 그 시각 이후의 결제와 다음 날부터의 일정만 반영한다", () => {
    const anchored: Plan = { ...plan, kept: 300, balance_at: "2026-12-12T20:00:00+09:00" };
    const spends: Spend[] = [
      { spend_id: 1, spent_at: "2026-12-12T10:00:00+09:00", merchant: "m", amount: 40, card: "", category: "x" }, // 센 시각 이전 → 이미 반영됨
      { spend_id: 2, spent_at: "2026-12-12T21:00:00+09:00", merchant: "m", amount: 30, card: "", category: "x" }, // 같은 날 센 뒤 → 반영
      { spend_id: 3, spent_at: "2026-12-13T09:00:00+09:00", merchant: "m", amount: 20, card: "", category: "x" },
    ];
    const s = balanceSeries(anchored, spends, customPeriod("2026-12-10", "2026-12-31"), "2026-12-13");
    expect(s[0]!.day).toBe("2026-12-12"); // 센 날부터 그린다
    const by = (d: string) => s.find((b) => b.day === d)!.balance;
    expect(by("2026-12-12")).toBe(270); // 300 − 30
    expect(by("2026-12-13")).toBe(250); // − 20
    expect(by("2026-12-15")).toBe(-50); // 카드 −300
    expect(by("2026-12-31")).toBe(-150); // 원리금 −100 (12/10 월급은 센 날 이전이라 제외)
  });
  it("가장 낮은 날은 오늘부터 앞으로만 본다", () => {
    const s = balanceSeries(plan, [], period, "2026-12-16");
    const low = lowPoint(s, "2026-12-16")!;
    expect(low.day >= "2026-12-16").toBe(true);
    expect(low.balance).toBe(Math.min(...s.filter((b) => b.day >= "2026-12-16").map((b) => b.balance)));
  });
  it("기간이 이미 끝났으면 마지막 날, 비면 null", () => {
    const s = balanceSeries(plan, [], customPeriod("2026-12-10", "2026-12-12"), "2027-01-01");
    expect(lowPoint(s, "2027-01-01")!.day).toBe("2026-12-12");
    expect(lowPoint([], "2026-12-01")).toBeNull();
  });
  it("다가오는 일정은 오늘 이후 60일 안의 발생일을 날짜순으로, 반복은 다음 날짜로", () => {
    const u = upcoming(plan, "2026-12-16", 3);
    expect(u.map((i) => [i.date, i.title])).toEqual([["2026-12-20", "메모"], ["2026-12-31", "원리금"], ["2027-01-10", "월급"]]);
  });
});

describe("format", () => {
  it("금액·부호·시각", () => {
    expect(won(900000)).toBe("900,000원");
    expect(signed(1200000)).toBe("+1,200,000");
    expect(signed(-50000)).toBe("-50,000");
    expect(shortTime("2026-12-07T15:43:00+09:00")).toBe("12/7 15:43");
  });
  it("한도 단계: 서버와 같은 80% / 100% 경계", () => {
    expect(levelOf(79999, 100000)).toBe("ok");
    expect(levelOf(80000, 100000)).toBe("warn");
    expect(levelOf(99999, 100000)).toBe("warn");
    expect(levelOf(100000, 100000)).toBe("over");
    expect(levelOf(5, 0)).toBe("ok");
    expect(percent(82000, 100000)).toBe(82);
    expect(percent(99999, 100000)).toBe(99);
  });
});

describe("직접 정한 기간", () => {
  it("끝일을 포함해 다음 날을 끝(미포함)으로 둔다", () => {
    expect(customPeriod("2026-12-10", "2027-01-09")).toEqual({ start: "2026-12-10", endExclusive: "2027-01-10", label: "12/10 ~ 1/9" });
  });
  it("계획에 기간이 있으면 그것을, 없으면 월급일 주기를 쓴다", () => {
    const plan = { cycle_start_day: 10, period_start: "2026-12-01", period_end: "2026-12-07" };
    expect(periodOf(plan, at("2026-12-20")).label).toBe("12/1 ~ 12/7");
    expect(periodOf({ cycle_start_day: 10 }, at("2026-12-20")).label).toBe("12/10 ~ 1/9");
    expect(periodOf(null, at("2026-12-20")).label).toBe("12/10 ~ 1/9");
  });
  it("기본 입력 범위는 주기의 첫날~마지막 날", () => {
    expect(defaultRange(at("2026-12-20"))).toEqual({ start: "2026-12-10", end: "2027-01-09" });
  });
});

describe("목표 잔액", () => {
  it("예상이 목표 이상이면 달성, 미만이면 부족분을 돌려준다", () => {
    expect(targetGap(500, 300)).toEqual({ diff: 200, reached: true });
    expect(targetGap(300, 300)).toEqual({ diff: 0, reached: true });
    expect(targetGap(250, 300)).toEqual({ diff: -50, reached: false });
  });
  it("목표가 없으면(0 이하) 비교하지 않는다", () => {
    expect(targetGap(500, 0)).toBeNull();
    expect(targetGap(500, -1)).toBeNull();
  });
});

describe("일별·주별 전환용 계산", () => {
  const sp = (id: number, day: string, amount: number): Spend => ({ spend_id: id, spent_at: `${day}T12:00:00+09:00`, merchant: "m", amount, card: "", category: "x" });
  it("월요일 찾기와 날짜 더하기", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07"); // 월
    expect(mondayOf("2026-12-13")).toBe("2026-12-07"); // 일
    expect(mondayOf("2026-12-08")).toBe("2026-12-07");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-12-01", -1)).toBe("2026-11-30");
  });
  it("하루 합계", () => {
    const s = [sp(1, "2026-12-07", 100), sp(2, "2026-12-07", 50), sp(3, "2026-12-08", 7)];
    expect(dayTotal(s, "2026-12-07")).toBe(150);
    expect(dayTotal(s, "2026-12-09")).toBe(0);
  });
  it("주별: 월요일 시작, 오늘이 속한 주까지, 0원 주도 채운다", () => {
    const p = customPeriod("2026-11-30", "2026-12-20"); // 월요일 시작
    const s = [sp(1, "2026-11-30", 10), sp(2, "2026-12-06", 5), sp(3, "2026-12-14", 20)];
    const rows = weekly(s, p, "2026-12-16");
    expect(rows).toEqual([{ day: "2026-11-30", amount: 15 }, { day: "2026-12-07", amount: 0 }, { day: "2026-12-14", amount: 20 }]);
  });
  it("주별: 기간이 이미 끝났으면 마지막 날이 속한 주까지", () => {
    const p = customPeriod("2026-11-30", "2026-12-13");
    expect(weekly([], p, "2027-01-01").map((r) => r.day)).toEqual(["2026-11-30", "2026-12-07"]);
  });
});

describe("결제 내역 거르기·묶기", () => {
  const sp = (id: number, at: string, merchant: string, amount: number, category: string): Spend => ({ spend_id: id, spent_at: at, merchant, amount, card: "", category });
  const list = [
    sp(3, "2026-12-08T09:29:00+09:00", "우지커피 구로지타워점", 3300, "카페"),
    sp(2, "2026-12-07T15:43:00+09:00", "지타워약국", 3000, "의료"),
    sp(1, "2026-12-07T09:06:00+09:00", "우지커피 구로지타워", 2000, "카페"),
  ];
  it("가맹점 검색은 대소문자를 가리지 않고, 카테고리와 함께 걸린다", () => {
    expect(filterPayments(list, { query: "우지", category: null }).map((s) => s.spend_id)).toEqual([3, 1]);
    expect(filterPayments(list, { query: "", category: "의료" }).map((s) => s.spend_id)).toEqual([2]);
    expect(filterPayments(list, { query: "약국", category: "카페" })).toEqual([]);
    expect(filterPayments(list, { query: "  ", category: null })).toHaveLength(3);
    expect(filterPayments([sp(9, "2026-12-08T10:00:00+09:00", "GS25", 1, "편의점")], { query: "gs", category: null })).toHaveLength(1);
  });
  it("날짜별로 묶어 합계를 낸다(최신 날짜 먼저, 안의 순서는 유지)", () => {
    const g = groupByDay(list);
    expect(g.map((x) => [x.day, x.total, x.items.map((i) => i.spend_id)])).toEqual([["2026-12-08", 3300, [3]], ["2026-12-07", 5000, [2, 1]]]);
    expect(groupByDay([])).toEqual([]);
  });
});

describe("취소(음수) 결제", () => {
  const sp = (id: number, day: string, category: string, amount: number): Spend => ({ spend_id: id, spent_at: `${day}T12:00:00+09:00`, merchant: "m", amount, card: "", category });
  it("카테고리 순지출이 0 이하가 되면 도넛 목록에서 뺀다", () => {
    const rows = categoryTotals([sp(1, "2026-12-07", "카페", 3000), sp(2, "2026-12-07", "카페", -3000), sp(3, "2026-12-07", "편의점", 2000), sp(4, "2026-12-07", "의료", -500)]);
    expect(rows.map((r) => r.category)).toEqual(["편의점"]);
    expect(rows[0]!.share).toBe(100);
  });
  it("취소는 하루·한 주·잔액 합계에서 빠진다", () => {
    const s = [sp(1, "2026-12-07", "카페", 3000), sp(2, "2026-12-07", "카페", -1000)];
    expect(dayTotal(s, "2026-12-07")).toBe(2000);
    const plan = { cycle_start_day: 10, allowance_target: 0, kept: 10000, holding: 0, items: [], period_start: "2026-12-01", period_end: "2026-12-31" } as Plan;
    const series = balanceSeries(plan, s, customPeriod("2026-12-01", "2026-12-31"), "2026-12-07");
    expect(series.find((b) => b.day === "2026-12-07")!.balance).toBe(8000); // 10,000 − 3,000 + 1,000
  });
});

describe("balanceSeries — 납부 확인(체크 대상 일정)", () => {
  const plan = (): Plan => ({
    cycle_start_day: 10, allowance_target: 0, kept: 500_000, holding: 0, period_start: "2026-12-10", period_end: "2027-01-09", balance_at: "2026-12-10T08:00:00+09:00",
    items: [
      { date: "2026-12-20", title: "보험", amount: -60_000, kind: "expense", repeat: "monthly", checklist: true },
      { date: "2026-12-26", title: "회비", amount: -1_000, kind: "expense", repeat: "monthly" },
    ],
  });
  const p = customPeriod("2026-12-10", "2027-01-09");
  const at = (s: ReturnType<typeof balanceSeries>, day: string) => s.find((b) => b.day === day)!.balance;
  it("확인 전에는 날짜가 지났어도 지금 남은 돈에 안 빠진다(앞으로 나갈 돈)", () => {
    const s = balanceSeries(plan(), [], p, "2026-12-21");
    expect(at(s, "2026-12-21")).toBe(500_000); // 12/21까지는 아직
    expect(at(s, "2026-12-22")).toBe(500_000 - 60_000); // 내일로 밀려 예정에 남아 있다
  });
  it("확인하면 나간 돈이 되어 지금 남은 돈에서 빠지고, 기간 끝 예상은 같다", () => {
    const none = balanceSeries(plan(), [], p, "2026-12-21");
    const done = balanceSeries(plan(), [], p, "2026-12-21", new Set(["보험|2026-12-20"]));
    expect(at(done, "2026-12-21")).toBe(500_000 - 60_000);
    expect(done[done.length - 1]!.balance).toBe(none[none.length - 1]!.balance);
  });
  it("날짜 전에 미리 냈어도 확인한 날(오늘)부터 빠진다", () => {
    const early = balanceSeries(plan(), [], p, "2026-12-15", new Set(["보험|2026-12-20"]));
    expect(at(early, "2026-12-15")).toBe(500_000 - 60_000);
  });
  it("체크 대상이 아닌 일정은 예전처럼 날짜가 오면 빠진다", () => {
    const s = balanceSeries(plan(), [], p, "2026-12-27");
    expect(at(s, "2026-12-27")).toBe(500_000 - 1_000);
  });
});
