<script setup lang="ts">
import LimitInput from "@/components/budget/LimitInput.vue";
import { itemKey } from "@/lib/plan";
import { ChevronDown, ChevronRight, Plus } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { toast } from "vue-sonner";
import { getRecommendation, getSpends, putFlex, putLimits, setApproval } from "@/api/spend";
import type { PlanItem, Recommendations, RecommendationItem, Spend } from "@/api/types";
import AppHeader from "@/components/AppHeader.vue";
import LedgerList from "@/components/budget/LedgerList.vue";
import PlanItemRow from "@/components/budget/PlanItemRow.vue";
import BudgetsSkeleton from "@/components/skeletons/BudgetsSkeleton.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { targetGap } from "@/lib/aggregate";
import { fetchConfirmedState } from "@/lib/confirmed";
import { buildLedger, type LedgerRow } from "@/lib/ledger";
import { useBadges } from "@/stores/badges";
import { budgetChanges, budgetTotals, ESSENTIAL_DEFAULT, essentialLeft, FLEX_KEY, flexLeft, flexSpent, isEssential, parseLimit, projectedEndBalance, spentByCategory } from "@/lib/budget";
import { periodFixedCosts } from "@/lib/fixedCosts";
import { kstDate, periodOf } from "@/lib/cycle";
import { signed, won } from "@/lib/format";
import { groupPlan } from "@/lib/planGroups";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/stores/permissions";
import CrossfadeSwap from "@/ux/vue/CrossfadeSwap.vue";
import { useBooted } from "@/ux/vue/useBooted";
import { usePlanEditor } from "@/usePlanEditor";

// 예산 화면 = 이 주기의 예산. ① 주기(기간·지금 남은 돈·목표) ② 필요 예상 예산 ③ 카테고리 예산 ④ 고정비용(카드대금 안에 포함된 항목은 카드대금 아래에 묶음) ⑤ 수입.
// 원리금 출납은 예산이 아니라 따로 다루므로 하위 화면(`/budgets/loans`)으로 뺐다.
const perms = usePermissions();
const router = useRouter();
const ed = usePlanEditor();
const data = ref<Recommendations | null>(null);
const inputs = ref<Record<string, string>>({});
const loading = ref(true);
const saving = ref(false);
const error = ref<string | null>(null);
const cycleOpen = ref(false);
// 뼈대는 첫 로딩에만 쓴다(래치). 저장 뒤 다시 받을 때 뼈대로 돌아가면 화면이 접혔다 펴져서 어색하다(design-system loading.md §1).
const booted = useBooted(() => !loading.value || !!error.value);

const canBudget = computed(() => perms.canAny(["budgets:read", "budgets:write"]));
const canWrite = computed(() => perms.can("budgets:write"));
const canPlan = computed(() => perms.can("plan:write"));
const showFixed = computed(() => perms.can("calendar:fixed"));
const needPlan = computed(() => canPlan.value || showFixed.value);

// 평균이 0이고 한도도 없는 카테고리는 보여 줄 것이 없다.
const items = computed(() => (data.value?.items ?? []).filter((i) => i.average_monthly > 0 || i.current_limit !== null));
// 예비비는 카테고리 줄 맨 끝에 붙는 한 줄이다(저장·합계 계산은 다른 카테고리와 같다).
const reserveItem = computed<RecommendationItem>(() => ({ category: "예비비", average_monthly: 0, suggested: data.value?.reserve_suggested ?? 0, current_limit: data.value?.reserve_current ?? null }));
const rows = computed(() => [...items.value, reserveItem.value]);
// 필수(보호)는 카테고리별 한도, 재량은 한 숫자. 서버가 정본(`essential`)이고 없으면 기본값.
const essential = computed(() => data.value?.essential ?? ESSENTIAL_DEFAULT);
const essentialRows = computed(() => rows.value.filter((r) => isEssential(r.category, essential.value)));
// 필수 줄: 예비비는 맨 끝
const essentialItems = computed(() => essentialRows.value);
const flexItems = computed(() => items.value.filter((r) => !isEssential(r.category, essential.value)));
const flexRow = computed(() => ({
  average: flexItems.value.reduce((a, r) => a + r.average_monthly, 0),
  suggested: flexItems.value.reduce((a, r) => a + r.suggested, 0),
  names: flexItems.value.map((r) => r.category).join("·"),
}));
const flexValue = computed(() => { const v = parseLimit(inputs.value[FLEX_KEY] ?? ""); return v ?? null; });
const totals = computed(() => ({ ...budgetTotals(essentialRows.value, inputs.value), flex: flexValue.value ?? 0 }));
const needed = computed(() => totals.value.needed + totals.value.flex);
// 일정을 고치는 대로 고정비용 링크 카드의 합이 바뀐다(저장 전 값 기준). 예산 합계에는 더하지 않는다.
const fixed = computed(() => {
  try { return periodFixedCosts(ed.plan.value, new Date()); } catch { return periodFixedCosts(null, new Date()); }
});
const groups = computed(() => groupPlan(ed.plan.value.items));
const loanTotal = computed(() => groups.value.loan.reduce((s, i) => s + Math.abs(i.amount), 0));
const periodStart = computed({ get: () => ed.plan.value.period_start ?? "", set: (v: string) => { ed.plan.value.period_start = v; } });
const periodEnd = computed({ get: () => ed.plan.value.period_end ?? "", set: (v: string) => { ed.plan.value.period_end = v; } });
// 센 뒤 이미 쓴 돈(현금에서 빠진 것)과 이번 주기 카테고리별 지출. 필수 남은 한도·재량 남은 한도는 카테고리/재량별로 따로 구해 초과분을 다른 한도가 메우지 못하게 한다.
const spentSince = ref(0);
const spends = shallowRef<Spend[]>([]);
const canApprove = ref(false);
const busy = ref<string | null>(null);
const badges = useBadges();
const todayYmd = () => { const t = kstDate(new Date()); return `${t.y}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`; };
const ledger = computed(() => (canPlan.value && ed.loaded.value ? buildLedger({ plan: ed.plan.value, spends: spends.value, confirmed: ed.confirmed.value, today: todayYmd() }) : null));
// 납부 확인: 화면을 먼저 바꾸고(낙관적) 요청한다. 실패하면 되돌린다.
async function toggleConfirm(row: LedgerRow) {
  if (!row.confirmKey || busy.value) return;
  const key = row.confirmKey;
  const was = ed.confirmed.value.has(key);
  const before = ed.confirmed.value;
  const next = new Set(before);
  if (was) next.delete(key); else next.add(key);
  ed.setConfirmed(next);
  busy.value = key;
  try {
    await setApproval(key, !was);
    toast.success(was ? "확인을 취소했어요" : "납부 확인했어요");
    void badges.refresh(true);
  } catch (e) {
    ed.setConfirmed(before);
    toast.error(e instanceof Error ? e.message : "처리하지 못했어요");
  } finally {
    busy.value = null;
  }
}
const spentCat = ref<Record<string, number>>({});
const essentialLeftValue = computed(() => essentialLeft(rows.value, inputs.value, spentCat.value, essential.value));
const flexLeftValue = computed(() => flexLeft(flexValue.value, spentCat.value, essential.value));
const parts = computed(() => ed.previewParts.value);
// 센 시각 이후 이미 쓴 돈(오늘까지의 지출)은 잔액에서 빠지고, 앞으로 쓸 변동 예산도 빠진다.
const projected = computed(() => (parts.value ? projectedEndBalance(parts.value.end, spentSince.value, essentialLeftValue.value, flexLeftValue.value) : null));
const projectedGap = computed(() => (projected.value === null ? null : targetGap(projected.value, Number(ed.plan.value.allowance_target) || 0)));
const breakdownOpen = ref(false);
const flexInvalid = computed(() => parseLimit(inputs.value[FLEX_KEY] ?? "") === undefined);
const flexChanged = computed(() => !flexInvalid.value && flexValue.value !== (data.value?.flex_current ?? null));
const budgetDirty = computed(() => { const b = budgetChanges(essentialRows.value, inputs.value); return b.changes.length > 0 || b.invalid !== null || flexInvalid.value || flexChanged.value; });
const hasChanges = computed(() => (canWrite.value && budgetDirty.value) || (canPlan.value && ed.dirty.value));
const periodLabel = computed(() => {
  const s = ed.plan.value.period_start, e = ed.plan.value.period_end;
  if (!s || !e) return "";
  const f = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  return `${f(s)} ~ ${f(e)}`;
});
// 이미 지나간 한 번짜리 항목은 접어 둔다.
const isPast = (i: PlanItem) => i.repeat !== "monthly" && !!ed.plan.value.period_start && i.date < ed.plan.value.period_start;
const split = (list: PlanItem[]) => ({ now: list.filter((i) => !isPast(i)), past: list.filter(isPast) });
const fixedCount = computed(() => groups.value.fixed.length + groups.value.cards.reduce((n, c) => n + c.children.length, 0) + groups.value.orphans.length);
const incomeSplit = computed(() => split(groups.value.income));
const fresh = new WeakSet<PlanItem>();

async function load() {
  loading.value = true;
  error.value = null;
  try {
    const [rec] = await Promise.all([
      canBudget.value ? getRecommendation() : Promise.resolve(null),
      needPlan.value ? ed.load().catch((e) => { toast.error(e instanceof Error ? e.message : "계획을 불러오지 못했어요."); }) : Promise.resolve(),
    ]);
    data.value = rec;
    if (canPlan.value) {
      const c = await fetchConfirmedState(ed.plan.value);
      ed.setConfirmed(c.keys);
      canApprove.value = c.canApprove;
    }
    spentSince.value = 0;
    spends.value = [];
    spentCat.value = {};
    if (canPlan.value && ed.plan.value.period_start && ed.plan.value.period_end) {
      try {
        const at = ed.plan.value.balance_at ?? "";
        const list = await getSpends(periodOf(ed.plan.value, new Date()));
        // 취소·환불(음수)도 함께 합쳐 대시보드 잔액과 같은 값으로 맞춘다.
        spentSince.value = Math.max(0, list.filter((s) => !at || s.spent_at > at).reduce((a, s) => a + s.amount, 0));
        spentCat.value = spentByCategory(list);
        spends.value = list;
      } catch { /* 결제를 못 받으면 쓴 돈 0으로 본다(권한 없는 키 등) */ }
    }
    if (rec) {
      const map = Object.fromEntries([...rec.items, { category: "예비비", current_limit: rec.reserve_current }].map((i) => [i.category, i.current_limit === null ? "" : String(i.current_limit)]));
      // 재량 한 숫자: 저장된 값, 없으면 예전 재량 카테고리 한도의 합(저장하면 그 값이 한 숫자가 된다).
      const ess = rec.essential ?? ESSENTIAL_DEFAULT;
      const legacy = rec.items.filter((i) => !isEssential(i.category, ess)).reduce((a, i) => a + (i.current_limit ?? 0), 0);
      const flex = rec.flex_current ?? (legacy > 0 ? legacy : null);
      inputs.value = { ...map, [FLEX_KEY]: flex === null ? "" : String(flex) };
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
// 폰에서 탭을 열어 둔 채 돌아오면 그 사이 생긴 결제가 반영되도록 다시 받는다(고치던 중이면 건드리지 않는다).
const onVisible = () => { if (document.visibilityState === "visible" && !saving.value && !hasChanges.value) void load(); };
onMounted(() => document.addEventListener("visibilitychange", onVisible));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", onVisible));
// 줄마다 이번 주기에 쓴 돈과 남은 한도(카테고리: max(0, 한도 − 쓴 돈), 재량: max(0, 한 숫자 − 쓴 재량)).
// 한도 칸은 평소엔 글자로만 보이고, 줄을 누르면 고칠 수 있게 열린다.
const openRows = ref<Set<string>>(new Set());
const isOpen = (key: string) => openRows.value.has(key);
const toggleRow = (key: string) => { const n = new Set(openRows.value); if (n.has(key)) n.delete(key); else n.add(key); openRows.value = n; };
const limitText = (key: string) => { const v = parseLimit(inputs.value[key] ?? ""); return v === undefined ? "확인 필요" : v === null ? "없음" : won(v); };
const spentText = (n: number) => (n > 0 ? `${signed(-n)}원` : "0원");
const usedOf = (category: string) => spentCat.value[category] ?? 0;
const leftOf = (category: string) => { const l = parseLimit(inputs.value[category] ?? ""); return l ? Math.max(0, l - usedOf(category)) : null; };
const flexUsed = computed(() => flexSpent(spentCat.value, essential.value));
const flexLeftShown = computed(() => (flexValue.value ? flexLeftValue.value : null));

const fill = () => {
  const next = { ...inputs.value };
  for (const it of essentialRows.value) if (it.suggested > 0) next[it.category] = String(it.suggested);
  if (flexRow.value.suggested > 0) next[FLEX_KEY] = String(flexRow.value.suggested);
  inputs.value = next;
};
const mark = (item: PlanItem) => { fresh.add(item); return item; };
const addIncome = () => mark(ed.add({ kind: "income", layer: "income", repeat: null }));

async function save() {
  if (saving.value) return;
  const b = budgetChanges(essentialRows.value, inputs.value);
  if (canWrite.value && b.invalid) return void toast.error(`${b.invalid} 금액을 확인해 주세요(숫자만)`);
  if (canWrite.value && flexInvalid.value) return void toast.error("재량 금액을 확인해 주세요(숫자만)");
  if (canPlan.value) {
    const err = ed.check();
    if (err) return void toast.error(err);
  }
  saving.value = true;
  try {
    if (canWrite.value && b.changes.length) await putLimits(b.changes);
    if (canWrite.value && flexChanged.value) await putFlex(flexValue.value);
    if (canPlan.value) await ed.save();
    toast.success("저장했어요");
    await load();
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "저장하지 못했어요");
    await load();
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen">
    <AppHeader title="예산" back="analysis" />
    <main class="mx-auto max-w-3xl space-y-4 px-4 py-6 sm:px-6">
      <CrossfadeSwap :loading="!booted">
        <template #skeleton><BudgetsSkeleton :with-fixed="showFixed" :with-plan="canPlan" :rows="Math.max(rows.length, 6)" /></template>
        <p v-if="error" class="text-destructive text-sm">불러오지 못했어요: {{ error }}</p>
        <div v-else class="space-y-4">
          <!-- ① 주기 -->
          <section v-if="canPlan">
            <div>
              <button type="button" class="flex w-full touch-manipulation items-center gap-3 py-2 text-left"  data-testid="cycle-toggle" :aria-expanded="cycleOpen" @click="cycleOpen = !cycleOpen">
                <span class="min-w-0 flex-1">
                  <span class="tabular block text-2xl font-semibold tracking-tight">{{ periodLabel }}</span>
                  <span class="text-muted-foreground tabular block text-xs">센 금액 {{ won(ed.plan.value.kept) }} · {{ ed.targetOn.value ? `목표 ${won(Number(ed.plan.value.allowance_target) || 0)}` : "목표 없음" }}</span>
                </span>
                <ChevronDown :class="cn('text-muted-foreground size-4 shrink-0 transition-transform', cycleOpen && 'rotate-180')" />
              </button>
              <div class="tl-fold" :data-open="cycleOpen">
                <div class="tl-fold__inner">
                  <div class="grid gap-4 py-4 sm:grid-cols-2 [&>*]:min-w-0">
                    <div class="space-y-2"><Label for="ps">시작일</Label><Input id="ps" v-model="periodStart" type="date" required class="w-full min-w-0" /></div>
                    <div class="space-y-2"><Label for="pe">종료일</Label><Input id="pe" v-model="periodEnd" type="date" required class="w-full min-w-0" /></div>
                    <div class="space-y-2"><Label for="kept">지금 남은 돈 (원)</Label><Input id="kept" v-model.number="ed.plan.value.kept" type="number" inputmode="numeric" min="0" /><p v-if="ed.asOf.value" class="text-muted-foreground text-xs">{{ ed.asOf.value }}</p></div>
                    <div class="space-y-2">
                      <div class="flex items-center justify-between">
                        <Label for="target-on">목표 잔액</Label>
                        <Switch id="target-on" :model-value="ed.targetOn.value" aria-label="목표 잔액 켜기" @update:model-value="ed.toggleTarget" />
                      </div>
                      <Input v-if="ed.targetOn.value" id="target" v-model.number="ed.plan.value.allowance_target" type="number" inputmode="numeric" min="1" placeholder="원" aria-label="목표 잔액 (원)" />
                    </div>
                  </div>
                  <div class="space-y-2 py-4">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-sm font-semibold">수입</span>
                      <Button variant="outline" size="sm" class="gap-1" @click="addIncome"><Plus class="size-4" />추가</Button>
                    </div>
                    <div>
                      <PlanItemRow v-for="i in incomeSplit.now" :key="itemKey(i)" :item="i" variant="income" :start-open="fresh.has(i)" @remove="ed.remove(i)" />
                    </div>
                    <details v-if="incomeSplit.past.length" class="text-sm">
                      <summary class="text-muted-foreground cursor-pointer text-xs">지난 항목 {{ incomeSplit.past.length }}개</summary>
                      <div class="pt-2"><PlanItemRow v-for="i in incomeSplit.past" :key="itemKey(i)" :item="i" variant="income" @remove="ed.remove(i)" /></div>
                    </details>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- 통장: 지금 남은 돈 + 예정/내역 -->
          <section v-if="ledger" class="space-y-4 pt-2">
            <div>
              <div class="text-muted-foreground text-xs">지금 남은 돈</div>
              <div class="tabular text-3xl font-semibold tracking-tight" data-testid="ledger-now">{{ won(ledger.now) }}</div>
            </div>
            <LedgerList :ledger="ledger" :can-approve="canApprove" :busy="busy" @toggle="toggleConfirm" />
          </section>

          <!-- ② 필요 예상 예산 -->
          <template v-if="data">
            <section class="pt-2">
              <div class="text-muted-foreground text-xs">필요 예상 예산</div>
              <div class="tabular text-2xl font-semibold tracking-tight" data-testid="needed-total">{{ won(needed) }}</div>
            </section>

            <!-- ③ 카테고리 예산 -->
            <div v-if="canWrite || canPlan" class="flex flex-wrap items-center gap-2">
              <Button v-if="canWrite" variant="outline" size="sm" @click="fill">추천 금액으로 채우기</Button>
              <div class="ml-auto flex items-center gap-3">
                <span v-if="canPlan && ed.problem.value" class="text-destructive max-w-60 text-xs">{{ ed.problem.value }}</span>
                <Button size="sm" :disabled="saving || (canPlan && !!ed.problem.value) || !hasChanges" @click="save">{{ saving ? "저장 중…" : "저장" }}</Button>
              </div>
            </div>
            <section>
              <div class="text-muted-foreground pb-1 text-xs font-medium">필수</div>
              <div v-for="i in essentialItems" :key="i.category" class="py-3">
                <button type="button" class="flex w-full touch-manipulation items-start gap-3 text-left" :data-testid="`row-${i.category}`" :aria-expanded="isOpen(i.category)" @click="toggleRow(i.category)">
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium">{{ i.category }}</span>
                    <span class="block text-xs"><span class="text-sky-500">#필수</span><span class="text-muted-foreground tabular"> 한도 {{ limitText(i.category) }}</span></span>
                  </span>
                  <span class="shrink-0 text-right">
                    <span class="tabular block font-semibold">{{ spentText(usedOf(i.category)) }}</span>
                    <span class="text-muted-foreground tabular block text-xs" :data-testid="`left-${i.category}`">잔여 {{ leftOf(i.category) === null ? "—" : won(leftOf(i.category)!) }}</span>
                  </span>
                </button>
                <div v-if="isOpen(i.category)" class="mt-1" :data-testid="`edit-${i.category}`">
                  <div class="text-muted-foreground tabular pb-1 text-xs">월평균 {{ i.average_monthly > 0 ? won(i.average_monthly) : "—" }} · 추천 {{ i.suggested > 0 ? won(i.suggested) : "—" }}</div>
                  <LimitInput v-model="inputs[i.category]" :label="i.category" :disabled="!canWrite" />
                </div>
              </div>
              <div class="text-muted-foreground pt-5 pb-1 text-xs font-medium">재량</div>
              <div class="py-3">
                <button type="button" class="flex w-full touch-manipulation items-start gap-3 text-left" data-testid="row-재량" :aria-expanded="isOpen(FLEX_KEY)" @click="toggleRow(FLEX_KEY)">
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium">{{ flexRow.names || "재량" }}</span>
                    <span class="block text-xs"><span class="text-sky-500">#재량</span><span class="text-muted-foreground tabular"> 한도 {{ limitText(FLEX_KEY) }}</span></span>
                  </span>
                  <span class="shrink-0 text-right">
                    <span class="tabular block font-semibold">{{ spentText(flexUsed) }}</span>
                    <span class="text-muted-foreground tabular block text-xs" data-testid="left-재량">잔여 {{ flexLeftShown === null ? "—" : won(flexLeftShown) }}</span>
                  </span>
                </button>
                <div v-if="isOpen(FLEX_KEY)" class="mt-1" data-testid="edit-재량">
                  <div class="text-muted-foreground tabular pb-1 text-xs">월평균 {{ flexRow.average > 0 ? won(flexRow.average) : "—" }} · 추천 {{ flexRow.suggested > 0 ? won(flexRow.suggested) : "—" }}</div>
                  <LimitInput v-model="inputs[FLEX_KEY]" label="재량" :disabled="!canWrite" />
                </div>
              </div>
            </section>
          </template>

          <template v-if="canPlan">
            <!-- 하위 화면 -->
            <div>
              <button type="button" class="hover:bg-muted/40 flex w-full items-center justify-between gap-3 py-3 text-left transition-colors" @click="router.push({ name: 'budget-fixed' })">
                    <div class="min-w-0">
                      <div class="text-sm font-semibold">고정비용</div>
                      <div class="tabular text-muted-foreground text-xs" data-testid="fixed-total">{{ fixedCount }}건 · {{ won(fixed.total) }}</div>
                    </div>
                    <ChevronRight class="text-muted-foreground size-4 shrink-0" />
              </button>
              <button type="button" class="hover:bg-muted/40 flex w-full items-center justify-between gap-3 py-3 text-left transition-colors" @click="router.push({ name: 'budget-loans' })">
                    <div class="min-w-0">
                      <div class="text-sm font-semibold">원리금 출납</div>
                      <div class="tabular text-muted-foreground text-xs">{{ groups.loan.length }}건 · 매월 {{ won(loanTotal) }}</div>
                    </div>
                    <ChevronRight class="text-muted-foreground size-4 shrink-0" />
              </button>
            </div>
          </template>

          <div v-if="canPlan" class="space-y-3 pt-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <button v-if="canPlan" type="button" class="touch-manipulation text-left" :aria-expanded="breakdownOpen" @click="breakdownOpen = !breakdownOpen">
                <span class="text-muted-foreground flex items-center gap-1 text-sm">기간 끝 예상 잔액<ChevronDown :class="cn('size-4 transition-transform', breakdownOpen && 'rotate-180')" /></span>
                <span class="tabular block text-lg font-semibold" data-testid="projected-balance">{{ projected === null ? "—" : won(projected) }}</span>
                <span v-if="projectedGap" :class="['block text-xs', projectedGap.reached ? 'text-success' : 'text-destructive']">{{ projectedGap.reached ? `목표보다 ${won(projectedGap.diff)} 많아요` : `목표까지 ${won(-projectedGap.diff)} 부족해요` }}</span>
              </button>
            </div>
            <div v-if="canPlan" class="tl-fold" :data-open="breakdownOpen">
              <div class="tl-fold__inner">
                <ul v-if="parts" class="tabular text-sm" data-testid="breakdown">
                  <li class="flex justify-between py-2"><span class="text-muted-foreground">지금 남은 돈</span><span>{{ won(parts.kept) }}</span></li>
                  <li v-if="spentSince > 0" class="flex justify-between py-2"><span class="text-muted-foreground">오늘까지의 지출</span><span>−{{ won(spentSince) }}</span></li>
                  <li v-if="parts.paidFixed > 0" class="flex justify-between py-2"><span class="text-muted-foreground">납부 확인</span><span>−{{ won(parts.paidFixed) }}</span></li>
                  <li class="flex justify-between py-2"><span class="text-muted-foreground">예정 수입</span><span>+{{ won(parts.income) }}</span></li>
                  <li class="flex justify-between py-2"><span class="text-muted-foreground">예정 지출(카드대금·직접 출금)</span><span>−{{ won(parts.outflow) }}</span></li>
                  <li class="flex justify-between py-2"><span class="text-muted-foreground">필수 잔여 한도</span><span>−{{ won(essentialLeftValue) }}</span></li>
                  <li class="flex justify-between py-2"><span class="text-muted-foreground">재량 잔여 한도</span><span>−{{ won(flexLeftValue) }}</span></li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </CrossfadeSwap>
    </main>
  </div>
</template>
