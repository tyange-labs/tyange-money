<script setup lang="ts">
import { Circle, CircleCheck } from "@lucide/vue";
import { computed, ref } from "vue";
import { dayLabel } from "@/lib/calendar";
import { signed, won } from "@/lib/format";
import type { Ledger, LedgerRow } from "@/lib/ledger";
import { cn } from "@/lib/utils";

// 통장 거래내역 모양: 날짜별로 이름·시각·#태그, 부호 있는 금액, 그 줄 뒤의 잔액. 예정 줄은 납부를 확인하면 내역으로 옮겨진다.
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
const LIMIT = 20;
const more = ref(false);
const upcomingGroups = computed(() => group(props.ledger.upcoming));
const historyRows = computed(() => (more.value ? props.ledger.history : props.ledger.history.slice(0, LIMIT)));
const historyGroups = computed(() => group(historyRows.value));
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

    <section data-testid="ledger-history">
      <h2 v-if="upcomingGroups.length" class="text-muted-foreground pb-1 text-xs font-medium">내역</h2>
      <p v-if="!historyGroups.length" class="text-muted-foreground text-sm">내역 없음</p>
      <div v-for="g in historyGroups" :key="g.day">
        <div class="text-muted-foreground pt-3 pb-1 text-xs font-semibold">{{ dayLabel(g.day) }}</div>
        <ul>
          <li v-for="r in g.rows" :key="r.id" class="flex items-start gap-3 py-3">
            <button v-if="r.confirmKey && canApprove" type="button" class="text-foreground mt-0.5 shrink-0 touch-manipulation" :aria-label="`${r.title} 납부 확인 취소`" :aria-pressed="r.confirmed" :disabled="busy === r.confirmKey" @click="emit('toggle', r)">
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
      <button v-if="!more && ledger.history.length > LIMIT" type="button" class="text-muted-foreground w-full touch-manipulation py-3 text-xs" @click="more = true">더 보기</button>
    </section>
  </div>
</template>
