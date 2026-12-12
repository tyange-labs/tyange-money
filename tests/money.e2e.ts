import { test } from "@e2e-dev/web";
import { expect } from "e2e";

// 금액이 화면에 올바르게 보이는지 — 목 데이터(src/api/mock.ts)의 가짜 값으로, 모델 없이(locator만) 돈다.
// 기대값은 앱 코드가 아니라 목 데이터를 손으로 더해서 적었다. 목 데이터를 바꾸면 여기도 같이 바꾼다.
//  필수 한도: 카페 60,000 + 교통 40,000 + 예비비 40,000 = 140,000 / 재량 한 숫자 150,000 → 필요 예상 예산 290,000
//  고정비용: 보험료 50,000 + 후원금 1,000 + (카드 안) 가 할부 30,000 + 나 구독 12,000 = 93,000 (카드대금 자체는 더하지 않는다)

test("예산: 필요 예상 예산은 변동 한도의 합이고 고정비용은 더하지 않는다", async ({ app, screen }) => {
  await app.open("/budgets");
  await expect(screen.getByTestId("needed-total")).toHaveText("290,000원");
  await expect(screen.getByTestId("fixed-total")).toContainText("93,000원");
  await expect(screen.getByText("총 383,000원")).toBeHidden();
});

test("예산: 한도를 고치면 필요 예상 예산이 그 차이만큼 바뀐다", async ({ app, screen }) => {
  await app.open("/budgets");
  await expect(screen.getByTestId("needed-total")).toHaveText("290,000원");
  await screen.getByTestId("row-교통").tap();
  await screen.getByLabel("교통 월 예산(원)").fill("90000");
  await expect(screen.getByTestId("needed-total")).toHaveText("340,000원");
});

test("메인: 오늘 지출 카드에 남은 잔액 줄이 있다", async ({ app, screen }) => {
  await app.open("/");
  await expect(screen.getByTestId("kpi-today")).toContainText("오늘 지출");
  await expect(screen.getByTestId("kpi-today")).toContainText("남은 잔액");
  // 목 지출은 날짜마다 달라서(오늘 0~3건) 금액을 고정하지 않고 관계로 확인한다: 남은 잔액 = 센 금액(1,000,000) − 오늘 지출.
  const text = (await screen.getByTestId("kpi-today").textContent()) ?? "";
  const today = money(text.slice(text.indexOf("오늘 지출"), text.indexOf("남은 잔액")));
  const left = money(text.slice(text.indexOf("남은 잔액")));
  expect(left).toBe(1_000_000 - today);
});

// 화면의 숫자끼리 맞는지(불변식): 기간 끝 예상 잔액 = 펼친 내역의 줄을 부호대로 더한 값.
// 줄을 빠뜨리거나 두 번 세면(예: 오늘 쓴 돈을 현금에서 안 뺌, 이미 낸 카드대금을 또 뺌) 여기서 걸린다.
const money = (s: string): number => {
  const m = s.match(/([+−-])?\s*([\d,]+)\s*원/);
  if (!m) throw new Error(`금액을 못 읽음: ${s}`);
  const n = Number(m[2]!.replace(/,/g, ""));
  return m[1] === "−" || m[1] === "-" ? -n : n;
};

test("예산: 기간 끝 예상 잔액이 펼친 내역의 합과 같다", async ({ app, screen }) => {
  await app.open("/budgets");
  await expect(screen.getByTestId("projected-balance")).toContainText("원");
  const shown = money((await screen.getByTestId("projected-balance").textContent()) ?? "");
  await screen.getByTestId("projected-balance").tap();
  await expect(screen.getByTestId("breakdown")).toBeVisible();
  const lines = ((await screen.getByTestId("breakdown").textContent()) ?? "").split(/(?<=원)/).filter((l) => l.trim());
  expect(lines.length).toBeGreaterThanOrEqual(4);
  const sum = lines.map(money).reduce((a, b) => a + b, 0);
  expect(sum).toBe(shown);
});

test("입력: 일정 이름을 한 글자씩 쳐도 포커스가 유지된다(키가 바뀌어 칸이 다시 만들어지면 안 된다)", async ({ app, screen }) => {
  await app.open("/budgets");
  await screen.getByTestId("cycle-toggle").tap();
  await screen.getByRole("button", "추가").first().tap();
  const name = screen.getByPlaceholder("이름").first();
  await name.focus();
  await name.pressSequentially("가나다라");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("가나다라");
});

test("예산: 한도를 고치면 저장이 켜지고, 잘못된 칸이 섞여도 저장이 켜진 채 그 칸이 표시된다", async ({ app, screen }) => {
  await app.open("/budgets");
  await expect(screen.getByRole("button", "저장")).toBeDisabled();
  await screen.getByTestId("row-교통").tap();
  await screen.getByTestId("row-카페").tap();
  await screen.getByLabel("교통 월 예산(원)").fill("90000");
  await expect(screen.getByRole("button", "저장")).toBeEnabled();
  await screen.getByLabel("카페 월 예산(원)").fill("abc");
  await expect(screen.getByRole("button", "저장")).toBeEnabled();
  await expect(screen.getByLabel("카페 월 예산(원)")).toHaveAttribute("aria-invalid", "true");
});

test("일관성: 대시보드의 남은 잔액 = 예산 화면의 '지금 남은 돈 − 오늘까지의 지출'", async ({ app, screen }) => {
  await app.open("/");
  await expect(screen.getByTestId("kpi-today")).toContainText("남은 잔액");
  const text = (await screen.getByTestId("kpi-today").textContent()) ?? "";
  const dash = money(text.slice(text.indexOf("남은 잔액")));
  await app.open("/budgets");
  await screen.getByTestId("projected-balance").tap();
  await expect(screen.getByTestId("breakdown")).toBeVisible();
  const rows = ((await screen.getByTestId("breakdown").textContent()) ?? "").split(/(?<=원)/).filter((l) => l.trim());
  const kept = money(rows.find((l) => l.includes("지금 남은 돈")) ?? "");
  const spentRow = rows.find((l) => l.includes("오늘까지의 지출"));
  expect(dash).toBe(kept + (spentRow ? money(spentRow) : 0));
});

test("예산: 0을 넣으면 '한도 없음'으로 처리되어 오류 없이 저장 대상이 된다", async ({ app, screen }) => {
  await app.open("/budgets");
  await screen.getByTestId("row-카페").tap();
  await screen.getByLabel("카페 월 예산(원)").fill("0");
  await expect(screen.getByLabel("카페 월 예산(원)")).not.toHaveAttribute("aria-invalid", "true");
  await expect(screen.getByRole("button", "저장")).toBeEnabled();
  await expect(screen.getByTestId("needed-total")).toHaveText("230,000원");
});

test("예산: '한도 없음' 버튼을 누르면 칸이 비워지고 눌린 상태가 되며 저장이 켜진다", async ({ app, screen }) => {
  await app.open("/budgets");
  await screen.getByTestId("row-카페").tap();
  await expect(screen.getByLabel("카페 월 예산(원)")).toHaveValue("60000");
  await screen.getByRole("button", "한도 없음").nth(0).tap();
  await expect(screen.getByLabel("카페 월 예산(원)")).toHaveValue("");
  await expect(screen.getByRole("button", "한도 없음").nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(screen.getByRole("button", "저장")).toBeEnabled();
  await expect(screen.getByTestId("needed-total")).toHaveText("230,000원");
});

test("재량: 카테고리별이 아니라 한 숫자로 입력하고 필요 예상 예산에 더해진다", async ({ app, screen }) => {
  await app.open("/budgets");
  await screen.getByTestId("row-재량").tap();
  await expect(screen.getByLabel("재량 월 예산(원)")).toHaveValue("150000");
  await expect(screen.getByLabel("편의점 월 예산(원)")).toBeHidden();
  await screen.getByLabel("재량 월 예산(원)").fill("100000");
  await expect(screen.getByTestId("needed-total")).toHaveText("240,000원");
  await expect(screen.getByRole("button", "저장")).toBeEnabled();
});

test("메인: 쓸 수 있는 돈과 하루 한도가 보인다", async ({ app, screen }) => {
  await app.open("/");
  await expect(screen.getByTestId("kpi-spendable")).toContainText("쓸 수 있는 돈");
  await expect(screen.getByTestId("kpi-spendable")).toContainText("130,000원");
  await expect(screen.getByTestId("kpi-spendable")).toContainText("6,500원");
});


test("예산: 줄마다 지출과 잔여 한도가 보이고, 한도를 고치면 잔여 한도가 따라 바뀐다", async ({ app, screen }) => {
  await app.open("/budgets");
  await expect(screen.getByTestId("left-재량")).toContainText("잔여");
  await expect(screen.getByTestId("left-교통")).toContainText("잔여 40,000원");
  await screen.getByTestId("row-교통").tap();
  await screen.getByLabel("교통 월 예산(원)").fill("90000");
  await expect(screen.getByTestId("left-교통")).toContainText("잔여 90,000원");
  await screen.getByRole("button", "한도 없음").nth(0).tap();
  await expect(screen.getByTestId("left-교통")).toContainText("잔여 —");
});

test("예산: 한도 입력 칸은 평소 숨어 있고 줄을 누르면 열린다(한도는 글자로 보인다)", async ({ app, screen }) => {
  await app.open("/budgets");
  await expect(screen.getByLabel("교통 월 예산(원)")).toBeHidden();
  await expect(screen.getByTestId("row-교통")).toContainText("한도 40,000원");
  await expect(screen.getByTestId("row-교통")).not.toContainText("월평균");
  await screen.getByTestId("row-교통").tap();
  await expect(screen.getByLabel("교통 월 예산(원)")).toBeVisible();
  await expect(screen.getByTestId("edit-교통")).toContainText("월평균");
  await expect(screen.getByTestId("edit-교통")).toContainText("추천");
  await screen.getByTestId("row-교통").tap();
  await expect(screen.getByLabel("교통 월 예산(원)")).toBeHidden();
});

test("헤더: 체크리스트에서 설정·분석 아이콘을 누르면 그 화면으로 이동한다", async ({ app, screen }) => {
  await app.open("/checklist");
  await screen.getByRole("button", "설정").tap();
  await expect(screen.getByText("변경 기록")).toBeVisible();
  await screen.getByRole("button", "분석").tap();
  await expect(screen.getByText("평가 보고서")).toBeVisible();
});

test("통장: 지금 남은 돈이 메인의 남은 잔액과 같다", async ({ app, screen }) => {
  await app.open("/");
  const text = (await screen.getByTestId("kpi-today").textContent()) ?? "";
  const dash = money(text.slice(text.indexOf("남은 잔액")));
  await app.open("/ledger");
  await expect(screen.getByTestId("ledger-now")).toContainText("원");
  expect(money((await screen.getByTestId("ledger-now").textContent()) ?? "")).toBe(dash);
});

test("통장: 납부를 확인하면 예정에서 내역으로 옮겨지고, 지금 남은 돈만 줄며 기간 끝 예상은 같다", async ({ app, screen }) => {
  await app.open("/ledger");
  await expect(screen.getByTestId("ledger-upcoming")).toContainText("보험료");
  const now0 = money((await screen.getByTestId("ledger-now").textContent()) ?? "");
  const end0 = money(((await screen.getByTestId("ledger-end").textContent()) ?? "").replace("기간 끝 예상", ""));
  await screen.getByRole("button", "보험료 납부 확인").tap();
  await expect(screen.getByTestId("ledger-history")).toContainText("보험료");
  const now1 = money((await screen.getByTestId("ledger-now").textContent()) ?? "");
  const end1 = money(((await screen.getByTestId("ledger-end").textContent()) ?? "").replace("기간 끝 예상", ""));
  expect(now1).toBe(now0 - 50_000);
  expect(end1).toBe(end0);
});
