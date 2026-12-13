<script setup lang="ts">
import { Circle, CircleCheck } from "@lucide/vue";
import { computed } from "vue";
import { dayLabel } from "@/lib/calendar";
import { signed, won } from "@/lib/format";
import type { Ledger, LedgerRow } from "@/lib/ledger";
import { cn } from "@/lib/utils";

// 통장 모양(소비 내역 제외): 날짜별로 이름·시각·#태그, 부호 있는 금액, 그 줄 뒤의 잔액. 예정 줄은 납부를 확인하면 납부 완료로 옮겨진다.
const props = defineProps<{ ledger: Ledger; canApprove: boolean; busy: string | null }>();
const emit = defineEmits<{ toggle: [row: LedgerRow] }>();

const group = (rows: LedgerRow[]) => {
  const out: { day: string; rows: LedgerRow[] }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.day === r.day) last.rows.push(r);
    else out.push({ day: r.day, rows: [r] });
  }
  return out;
};
const upcomingGroups = computed(() => group(props.ledger.upcoming));
// 소비 내역은 통장에 넣지 않는다. 납부 확인을 마친 일정만 남겨 두어 취소할 수 있게 한다.
const paidRows = computed(() => props.ledger.history.filter((r) => r.confirmKey && r.confirmed));
const amountText = (n: number) => `${signed(n)}원`;
</script>

<template>
  <div class="space-y-4">
    <section v-if="upcomingGroups.length" data-testid="ledger-upcoming">
      <h2 class="text-muted-foreground pb-1 text-xs font-medium">예정</h2>
      <div v-for="g in upcomingGroups" :key="g.day">
        <div class="text-muted-foreground pt-3 pb-1 text-xs font-semibold">{{ dayLabel(g.day) }}</div>
        <ul>
          <li v-for="r in g.rows" :key="r.id" class="flex items-start gap-3 py-3" :data-testid="`ledger-row-${r.title}`">
            <span v-if="canApprove && !r.confirmKey" class="size-5 shrink-0" aria-hidden="true" />
            <button v-if="r.confirmKey && canApprove" type="button" class="text-muted-foreground mt-0.5 shrink-0 touch-manipulation" :aria-label="`${r.title} 납부 확인`" :aria-pressed="r.confirmed" :disabled="busy === r.confirmKey" @click="emit('toggle', r)">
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

    <section v-if="paidRows.length" data-testid="ledger-paid">
      <h2 class="text-muted-foreground pb-1 text-xs font-medium">납부 완료</h2>
      <ul>
        <li v-for="r in paidRows" :key="r.id" class="flex items-start gap-3 py-3">
          <button v-if="canApprove" type="button" class="text-foreground mt-0.5 shrink-0 touch-manipulation" :aria-label="`${r.title} 납부 확인 취소`" aria-pressed="true" :disabled="busy === r.confirmKey" @click="emit('toggle', r)">
            <CircleCheck class="size-5" />
          </button>
          <div class="min-w-0 flex-1">
            <div class="truncate font-medium">{{ r.title }}</div>
            <div class="text-muted-foreground text-xs">{{ dayLabel(r.day) }}</div>
          </div>
          <div class="shrink-0 text-right">
            <div :class="cn('tabular font-semibold', r.amount > 0 && 'text-sky-500')">{{ amountText(r.amount) }}</div>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
