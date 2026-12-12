<script setup lang="ts">
import { Circle, CircleCheck } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { toast } from "vue-sonner";
import { getChecklist, getPlan, getSpends, setApproval } from "@/api/spend";
import type { Plan, Spend } from "@/api/types";
import AppHeader from "@/components/AppHeader.vue";
import { dayLabel } from "@/lib/calendar";
import { confirmedKeys } from "@/lib/confirmed";
import { addDays, kstDate, periodOf } from "@/lib/cycle";
import { signed, won } from "@/lib/format";
import { buildLedger, type LedgerRow } from "@/lib/ledger";
import { cn } from "@/lib/utils";
import { useBadges } from "@/stores/badges";
import { usePermissions } from "@/stores/permissions";
import CrossfadeSwap from "@/ux/vue/CrossfadeSwap.vue";
import SkeletonRows from "@/ux/vue/SkeletonRows.vue";
import { useBooted } from "@/ux/vue/useBooted";

// 통장 거래내역처럼: 날짜별로 이름·시각·태그, 부호 있는 금액, 그 줄 뒤의 잔액. 예정 줄은 납부를 확인하면 "나간 돈"으로 옮겨진다.
const perms = usePermissions();
const badges = useBadges();
const pad = (n: number) => String(n).padStart(2, "0");
const today = (() => { const t = kstDate(new Date()); return `${t.y}-${pad(t.m)}-${pad(t.d)}`; })();

const plan = shallowRef<Plan | null>(null);
const spends = shallowRef<Spend[]>([]);
const confirmed = ref<Set<string>>(new Set());
const canApprove = ref(false);
const loading = ref(true);
const error = ref<string | null>(null);
const busy = ref<string | null>(null);
const booted = useBooted(() => !loading.value || !!error.value);

async function load() {
  loading.value = true;
  error.value = null;
  try {
    plan.value = await getPlan();
    if (plan.value) {
      const period = periodOf(plan.value, new Date());
      const [sp, check] = await Promise.all([
        getSpends(period).catch(() => [] as Spend[]),
        perms.can("checklist:read") ? getChecklist(addDays(period.start, -10), addDays(period.endExclusive, 10)).catch(() => null) : Promise.resolve(null),
      ]);
      spends.value = sp;
      confirmed.value = check ? confirmedKeys(check.items) : new Set();
      canApprove.value = !!check && !!check.can_approve && !!check.simple && perms.can("checklist:approve");
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
const onVisible = () => { if (document.visibilityState === "visible" && !busy.value) void load(); };
onMounted(() => document.addEventListener("visibilitychange", onVisible));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", onVisible));

const ledger = computed(() => (plan.value ? buildLedger({ plan: plan.value, spends: spends.value, confirmed: confirmed.value, today }) : null));

const group = (rows: LedgerRow[]) => {
  const out: { day: string; rows: LedgerRow[] }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.day === r.day) last.rows.push(r);
    else out.push({ day: r.day, rows: [r] });
  }
  return out;
};
const upcomingGroups = computed(() => group(ledger.value?.upcoming ?? []));
const historyGroups = computed(() => group(ledger.value?.history ?? []));

// 납부 확인: 화면을 먼저 바꾸고(낙관적) 요청한다. 실패하면 되돌린다.
async function toggle(row: LedgerRow) {
  if (!row.confirmKey || busy.value) return;
  const key = row.confirmKey;
  const was = confirmed.value.has(key);
  const next = new Set(confirmed.value);
  if (was) next.delete(key); else next.add(key);
  const before = confirmed.value;
  confirmed.value = next;
  busy.value = key;
  try {
    await setApproval(key, !was);
    toast.success(was ? "확인을 취소했어요" : "납부 확인했어요");
    void badges.refresh(true);
  } catch (e) {
    confirmed.value = before;
    toast.error(e instanceof Error ? e.message : "처리하지 못했어요");
  } finally {
    busy.value = null;
  }
}
const amountText = (n: number) => `${signed(n)}원`;
</script>

<template>
  <div class="min-h-screen">
    <AppHeader title="통장" />
    <main class="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <CrossfadeSwap :loading="!booted">
        <template #skeleton><SkeletonRows :count="8" row-height="3.5rem" /></template>
        <p v-if="error" class="text-destructive text-sm">불러오지 못했어요: {{ error }}</p>
        <p v-else-if="!ledger" class="text-muted-foreground text-sm">돈 계획 없음</p>
        <div v-else class="space-y-6">
          <section>
            <div class="text-muted-foreground text-xs">지금 남은 돈</div>
            <div class="tabular text-3xl font-semibold tracking-tight" data-testid="ledger-now">{{ won(ledger.now) }}</div>
            <div class="text-muted-foreground tabular text-xs" data-testid="ledger-end">기간 끝 예상 {{ won(ledger.end) }}</div>
          </section>

          <section v-if="upcomingGroups.length" data-testid="ledger-upcoming">
            <h2 class="text-muted-foreground pb-1 text-xs font-medium">예정</h2>
            <div v-for="g in upcomingGroups" :key="g.day">
              <div class="text-muted-foreground pt-3 pb-1 text-xs font-semibold">{{ dayLabel(g.day) }}</div>
              <ul>
                <li v-for="r in g.rows" :key="r.id" class="flex items-start gap-3 py-3" :data-testid="`row-${r.title}`">
                  <button v-if="r.confirmKey && canApprove" type="button" class="text-muted-foreground mt-0.5 shrink-0 touch-manipulation" :aria-label="`${r.title} 납부 확인`" :aria-pressed="r.confirmed" :disabled="busy === r.confirmKey" @click="toggle(r)">
                    <CircleCheck v-if="r.confirmed" class="size-5" /><Circle v-else class="size-5" />
                  </button>
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-medium">{{ r.title }}</div>
                    <div class="text-xs"><span :class="r.state === 'due' ? 'text-destructive' : 'text-sky-500'">#{{ r.tag }}</span></div>
                  </div>
                  <div class="shrink-0 text-right">
                    <div :class="cn('tabular font-semibold', r.amount > 0 && 'text-sky-500')">{{ amountText(r.amount) }}</div>
                    <div class="text-muted-foreground tabular text-xs">{{ won(r.balance) }}</div>
                  </div>
                </li>
              </ul>
            </div>
          </section>

          <section data-testid="ledger-history">
            <h2 v-if="upcomingGroups.length" class="text-muted-foreground pb-1 text-xs font-medium">내역</h2>
            <p v-if="!historyGroups.length" class="text-muted-foreground text-sm">내역 없음</p>
            <div v-for="g in historyGroups" :key="g.day">
              <div class="text-muted-foreground pt-3 pb-1 text-xs font-semibold">{{ dayLabel(g.day) }}</div>
              <ul>
                <li v-for="r in g.rows" :key="r.id" class="flex items-start gap-3 py-3">
                  <button v-if="r.confirmKey && canApprove" type="button" class="text-foreground mt-0.5 shrink-0 touch-manipulation" :aria-label="`${r.title} 납부 확인 취소`" :aria-pressed="r.confirmed" :disabled="busy === r.confirmKey" @click="toggle(r)">
                    <CircleCheck class="size-5" />
                  </button>
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-medium">{{ r.title }}</div>
                    <div class="text-muted-foreground text-xs"><template v-if="r.time">{{ r.time }} </template><span class="text-sky-500">#{{ r.tag }}</span></div>
                  </div>
                  <div class="shrink-0 text-right">
                    <div :class="cn('tabular font-semibold', r.amount > 0 && 'text-sky-500')">{{ amountText(r.amount) }}</div>
                    <div class="text-muted-foreground tabular text-xs">{{ won(r.balance) }}</div>
                  </div>
                </li>
              </ul>
            </div>
            <div v-if="ledger.anchor" class="text-muted-foreground flex items-baseline justify-between pt-4 text-xs">
              <span>센 금액 · {{ ledger.anchor.at.slice(5, 10).replace("-", "/") }} {{ ledger.anchor.at.slice(11, 16) }}</span>
              <span class="tabular">{{ won(ledger.anchor.kept) }}</span>
            </div>
          </section>

          <RouterLink v-if="perms.can('payments:read')" :to="{ name: 'payments' }" class="text-muted-foreground block pt-2 text-xs">카테고리별 결제 보기 ›</RouterLink>
        </div>
      </CrossfadeSwap>
    </main>
  </div>
</template>
