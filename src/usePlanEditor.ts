import { computed, ref, watch } from "vue";
import { toast } from "vue-sonner";
import { getPlan, putPlan } from "@/api/spend";
import type { Plan, PlanItem } from "@/api/types";
import { balanceSeries, occurrences, targetGap } from "@/lib/aggregate";
import { customPeriod, defaultRange, kstDate } from "@/lib/cycle";
import { emptyPlan, newItem, normalizePlan, validatePlan } from "@/lib/plan";

const todayYmd = () => { const t = kstDate(new Date()); return `${t.y}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`; };
const nowKst = () => `${new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`;
// 금액 칸은 "지출"이어도 양수로 입력하고, 저장할 때 부호를 맞춘다(normalizePlan).
const shown = (n: number) => Math.abs(n);

// 목표 잔액 켜기/끄기. 서버는 금액 하나만 저장하므로 "꺼짐"은 0으로 저장하고, 마지막 금액은 이 기기에 기억해 뒀다가 다시 켤 때 되돌린다.
const REMEMBER_KEY = "spend.targetAmount";
const readRemembered = (): number => { try { return Number(localStorage.getItem(REMEMBER_KEY)) || 0; } catch { return 0; } };
const remember = (n: number) => { try { localStorage.setItem(REMEMBER_KEY, String(n)); } catch { /* 기억하지 못해도 동작에는 지장 없다 */ } };

/** 돈 계획(`Plan`) 한 벌을 불러와 고치고 저장하는 상태. 예산 화면과 원리금 출납 화면이 같은 계획을 각자 열어 쓴다. */
export function usePlanEditor() {
  const plan = ref<Plan>(emptyPlan());
  const snapshot = ref("");
  const loadedKept = ref<number | null>(null);
  const targetOn = ref(false);
  const loadedAt = ref<Date | null>(null);
  const saving = ref(false);
  const loaded = ref(false);
  /** 납부 확인이 끝난 회차 키(체크 대상 일정). 잔액 계산에서 예정 지출을 나간 돈으로 옮긴다. */
  const confirmed = ref<Set<string>>(new Set());
  const setConfirmed = (keys: Set<string>) => { confirmed.value = keys; };
  // 센 날(오늘)의 수입은 이미 "지금 남은 돈"에 들어 있다. 그 금액을 고치면 남은 돈도 같은 만큼 따라가고(syncedDelta),
  // 사용자가 남은 돈 칸을 직접 고친 것과는 구분해 기준 시각(balance_at)을 지키며 "센 뒤 쓴 돈"이 사라지지 않게 한다.
  const syncedDelta = ref(0);
  const keptTyped = computed(() => loadedKept.value !== null && plan.value.kept !== loadedKept.value + syncedDelta.value);
  let prevAmounts = new Map<PlanItem, number>();
  const anchorDay = () => (plan.value.balance_at ?? nowKst()).slice(0, 10);
  const noteAmounts = () => { prevAmounts = new Map(plan.value.items.map((i) => [i, i.amount])); };
  watch(() => plan.value.items.map((i) => [i, i.amount] as const), (cur) => {
    if (!loaded.value) return;
    const day = anchorDay();
    for (const [item, amount] of cur) {
      const before = prevAmounts.get(item) ?? 0;
      if (before !== amount && item.kind === "income" && item.date === day) {
        const delta = (Number(amount) || 0) - before;
        plan.value.kept = Math.max(0, plan.value.kept + delta);
        syncedDelta.value += delta;
      }
    }
    noteAmounts();
  });

  function apply(saved: Plan | null) {
    plan.value = saved ? { ...saved, items: saved.items.map((i) => ({ ...i, repeat: i.repeat ?? null, amount: shown(i.amount) })), next_kept_note: saved.next_kept_note ?? "" } : emptyPlan();
    loadedKept.value = plan.value.kept;
    syncedDelta.value = 0;
    noteAmounts();
    targetOn.value = (Number(plan.value.allowance_target) || 0) > 0;
    if (!plan.value.period_start || !plan.value.period_end) {
      const r = defaultRange(new Date(), plan.value.cycle_start_day);
      plan.value.period_start = r.start;
      plan.value.period_end = r.end;
    }
    try { snapshot.value = JSON.stringify(normalizePlan(plan.value)); } catch { snapshot.value = ""; }
    loadedAt.value = new Date();
    loaded.value = true;
  }

  async function load() {
    apply(await getPlan());
  }

  const dirty = computed(() => {
    if (!loaded.value) return false;
    try { return JSON.stringify(normalizePlan(plan.value)) !== snapshot.value; } catch { return true; }
  });
  const problem = computed(() => validatePlan(plan.value));

  /** 저장 전 검사. 문제가 있으면 사람이 읽을 메시지를 돌려준다. */
  function check(): string | null {
    if (targetOn.value && !(Number(plan.value.allowance_target) > 0)) return "목표 잔액 금액을 넣거나 스위치를 꺼 주세요.";
    return validatePlan(plan.value);
  }

  /** 바뀐 게 있으면 저장하고 서버가 돌려준 값으로 다시 맞춘다. 성공하면 true. */
  async function save(): Promise<boolean> {
    if (!dirty.value) return true;
    // 금액을 새로 입력했거나 처음이면 "지금 센 금액"으로 기준 시각을 갱신한다. 일정만 고친 때는 기준을 그대로 둔다.
    const next = normalizePlan(plan.value);
    if (!next.balance_at || keptTyped.value) next.balance_at = nowKst();
    const saved = await putPlan(next);
    apply(saved);
    return true;
  }

  const asOf = computed(() => {
    const at = plan.value.balance_at;
    if (!at || keptTyped.value) return "";
    const [d, t] = at.split("T");
    const [, m, day] = (d ?? "").split("-");
    return `${Number(m)}/${Number(day)} ${(t ?? "").slice(0, 5)} 기준`;
  });

  function toggleTarget(on: boolean) {
    const current = Number(plan.value.allowance_target) || 0;
    if (on) {
      plan.value.allowance_target = current > 0 ? current : readRemembered();
      targetOn.value = true;
    } else {
      if (current > 0) remember(current);
      plan.value.allowance_target = 0;
      targetOn.value = false;
    }
  }

  // 미리보기: 결제 기록 없이 일정만 반영한 기간 끝 예상 잔액(기간·값이 올바를 때만)
  const preview = computed(() => {
    if (problem.value) return null;
    const n = normalizePlan(plan.value);
    if (!n.balance_at || keptTyped.value) n.balance_at = nowKst();
    const s = balanceSeries(n, [], customPeriod(n.period_start!, n.period_end!), todayYmd(), confirmed.value);
    return s.length ? s[s.length - 1]!.balance : null;
  });
  /** 미리보기의 구성: 센 금액 + (센 날 이후) 예정 수입 − 예정 지출 = 일정 기준 기간 끝 잔액. 알림 전용 항목은 0으로 빠진다. */
  const previewParts = computed(() => {
    if (problem.value || preview.value === null) return null;
    const n = normalizePlan(plan.value);
    const p = customPeriod(n.period_start!, n.period_end!);
    const anchorDay = (n.balance_at ?? nowKst()).slice(0, 10);
    let income = 0, outflow = 0, paidFixed = 0;
    for (const o of occurrences(n, p.start, p.endExclusive)) {
      if (o.date <= anchorDay) continue;
      if (o.key && confirmed.value.has(o.key) && o.amount < 0) { paidFixed += -o.amount; continue; } // 확인한 납부는 예정이 아니라 나간 돈
      if (o.amount > 0) income += o.amount; else outflow += -o.amount;
    }
    return { kept: n.kept, income, outflow, paidFixed, end: preview.value };
  });
  const previewGap = computed(() => (preview.value === null ? null : targetGap(preview.value, Number(plan.value.allowance_target) || 0)));

  /** 항목 추가. 돌려준 객체가 plan.items 안의 그 항목(참조)이라 바로 고칠 수 있다. */
  function add(patch: Partial<PlanItem>): PlanItem {
    plan.value.items.push({ ...newItem(todayYmd()), ...patch });
    return plan.value.items[plan.value.items.length - 1]!;
  }
  /** 항목 삭제. 카드대금을 지우면 그 안의 자식은 부모 없는 항목이 된다(자식 표시만 해제). */
  function remove(item: PlanItem) {
    const idx = plan.value.items.indexOf(item);
    if (idx < 0) return;
    plan.value.items.splice(idx, 1);
    for (const i of plan.value.items) if (i.parent === item.title) i.parent = null;
  }
  /** 카드대금 이름을 바꾸면 그 안의 자식이 따라가도록 한다. */
  function rename(item: PlanItem, title: string) {
    const old = item.title;
    item.title = title;
    if (old !== title) for (const i of plan.value.items) if (i.parent === old) i.parent = title;
  }

  const todayDate = todayYmd;
  return { previewParts, confirmed, setConfirmed, plan, loaded, loadedAt, saving, dirty, problem, check, load, save, apply, add, remove, rename, targetOn, toggleTarget, preview, previewGap, asOf, todayDate, notify: toast };
}
