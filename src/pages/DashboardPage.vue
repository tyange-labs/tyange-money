<script setup lang="ts">

import { CreditCard, Target, Wallet } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useRouter } from "vue-router";
import SpendCalendar from "@/components/calendar/SpendCalendar.vue";
import { CALENDAR_PERMS } from "@/lib/calendar";
import KpiCard from "@/components/dashboard/KpiCard.vue";
import NoticeBanners from "@/components/dashboard/NoticeBanners.vue";
import AppHeader from "@/components/AppHeader.vue";
import { Button } from "@/components/ui/button";
import DashboardSkeleton from "@/components/skeletons/DashboardSkeleton.vue";
import CrossfadeSwap from "@/ux/vue/CrossfadeSwap.vue";
import Reveal from "@/ux/vue/Reveal.vue";
import { useBooted } from "@/ux/vue/useBooted";
import { won } from "@/lib/format";

import { usePermissions } from "@/stores/permissions";
import { useDashboard } from "@/useDashboard";

const d = useDashboard();
const perms = usePermissions();
const router = useRouter();

onMounted(d.load);
// 탭을 열어 둔 채 돌아오면 그 사이 생긴 결제를 다시 받는다.
const onVisible = () => { if (document.visibilityState === "visible") void d.load(); };
onMounted(() => document.addEventListener("visibilitychange", onVisible));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", onVisible));
// 첫 화면에 필요한 것이 모두 오면(또는 에러가 나면) 참이 되고 그대로 유지된다. 그 전에는 화면 전체를 뼈대 하나로 덮는다.
const booted = useBooted(() => !d.loading.value || !!d.error.value);

const gapSub = computed(() => {
  const g = d.gap.value, end = d.endBalance.value;
  if (!g || end === null) return "";
  return g.reached ? `예상 ${won(end)} · 목표보다 ${won(g.diff)} 많아요` : `예상 ${won(end)} · 목표까지 ${won(-g.diff)} 부족해요`;
});
</script>

<template>
  <div class="min-h-screen">
    <AppHeader wide />

    <main class="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <CrossfadeSwap :loading="!booted">
        <template #skeleton><DashboardSkeleton /></template>
        <div class="space-y-4">
          <Reveal :index="0">
            <h1 class="tabular text-xl font-semibold tracking-tight">{{ d.period.value.label }}</h1>
          </Reveal>

          <NoticeBanners />


          <div v-if="d.error.value" class="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm">
            불러오지 못했어요: {{ d.error.value }}
            <Button variant="outline" size="sm" class="ml-3" @click="d.load()">다시 시도</Button>
          </div>

          <Reveal v-if="!d.error.value && !d.plan.value" :index="1">
            <div class="bg-muted text-muted-foreground flex flex-wrap items-center justify-between gap-3 rounded-lg p-4 text-sm">
              <span>아직 예산이 없어요.</span>
              <Button v-if="perms.can('plan:write')" size="sm" @click="router.push({ name: 'budgets' })">예산 설정</Button>
            </div>
          </Reveal>

          <template v-else-if="!d.error.value">
            <Reveal v-if="perms.can('kpi:read')" :index="1">
              <section class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard data-testid="kpi-today" title="오늘 지출" :icon="Wallet" :value="won(d.todaySpent.value)">
                  <div v-if="d.nowBalance.value !== null" class="mt-3 flex items-baseline justify-between pt-2"><span class="text-muted-foreground text-sm">남은 잔액</span><span :class="['tabular text-sm font-semibold', d.nowBalance.value < 0 && 'text-destructive']">{{ won(d.nowBalance.value) }}</span></div>
                </KpiCard>
                <KpiCard v-if="d.target.value !== null && d.gap.value" title="목표 잔액" :icon="Target" :value="won(d.target.value)" :sub="gapSub" :tone="d.gap.value.reached ? 'good' : 'bad'" />
                <KpiCard v-if="d.nextExpense.value" title="다음 지출 일정" :icon="CreditCard" :value="won(Math.abs(d.nextExpense.value.amount))" :sub="`${d.nextExpense.value.title} · D-${d.dday.value}`" tone="warn" />
              </section>
            </Reveal>

            <Reveal v-if="perms.canAny(CALENDAR_PERMS)" :index="2"><SpendCalendar /></Reveal>
          </template>
        </div>
      </CrossfadeSwap>
    </main>
  </div>
</template>
