<script setup lang="ts">
import { useDark, useToggle } from "@vueuse/core";
import { ArrowLeft, ChartColumn, House, Landmark, ListChecks, LogOut, Moon, Settings, Sun } from "@lucide/vue";
import { computed, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/stores/auth";
import { useBadges } from "@/stores/badges";
import { usePermissions } from "@/stores/permissions";
import { canOpenRoute } from "@/lib/access";
import { cn } from "@/lib/utils";

/**
 * 모든 화면이 쓰는 헤더. 왼쪽은 (돌아가기) + 로고(누르면 홈; 대시보드에서만 서비스 이름 글자도), 오른쪽은 이 키로 볼 수 있는 화면으로 가는 아이콘 + 다크 모드 + 로그아웃.
 * 화면마다 달라지는 것은 `title`·`back`(선택)·`wide`와 `extra` 슬롯(분석의 일별/주별 같은 화면 전용 도구)뿐이다.
 */
const props = defineProps<{
  /** 화면 이름. 보이지 않는 h1(접근성)로만 쓰고, 없으면(대시보드 첫 화면) 서비스 이름을 글자로 보인다. */
  title?: string;
  /** 돌아가기 대상 라우트 이름(예: 예산 → 분석). 없으면 돌아가기 버튼을 두지 않는다 — 대시보드로 가는 길은 항상 있는 "홈" 아이콘이다. */
  back?: string;
  /** 본문 폭에 맞춰 넓게(max-w-6xl) */
  wide?: boolean;
}>();

const auth = useAuth();
const router = useRouter();
const route = useRoute();
const badges = useBadges();
const perms = usePermissions();
onMounted(() => { if (perms.loaded) void badges.refresh(); });
const dotOf = (name: string) => (name === "analysis" ? badges.analysis : name === "checklist" ? badges.checklist : false);
const isDark = useDark();
const toggleDark = useToggle(isDark);
const logout = () => { auth.logout(); router.push({ name: "login" }); };

const showBack = computed(() => !!props.back && canOpenRoute(router, props.back));

// 어느 화면에서나 같은 순서로 보인다. 이 키로 볼 수 없는 화면은 빠지고, 지금 있는 화면은 눌린 모양으로 표시한다.
const nav = computed(() => [
  { name: "dashboard", label: "홈", icon: House },
  { name: "analysis", label: "분석", icon: ChartColumn },
  { name: "checklist", label: "출납 체크리스트", icon: ListChecks },
  { name: "ledger", label: "통장", icon: Landmark },
  { name: "settings", label: "설정", icon: Settings },
].filter((n) => canOpenRoute(router, n.name)));
</script>

<template>
  <header class="bg-background/80 sticky top-0 z-10 border-b backdrop-blur">
    <div :class="cn('mx-auto flex items-center justify-between gap-2 px-4 py-3 sm:px-6', wide ? 'max-w-6xl' : 'max-w-3xl')">
      <div class="flex min-w-0 items-center gap-2">
        <Button v-if="showBack" variant="ghost" size="icon" aria-label="돌아가기" @click="router.push({ name: props.back! })"><ArrowLeft class="size-4" /></Button>
        <!-- 화면 제목 글자는 보이지 않게 둔다(지금 화면은 눌린 아이콘으로 알 수 있다). 스크린리더용 h1만 남긴다. -->
        <h1 v-if="title" class="sr-only">{{ title }}</h1>
        <button type="button" class="flex min-w-0 items-center gap-2" aria-label="대시보드 홈" @click="router.push({ name: 'dashboard' })">
          <span class="bg-foreground text-background grid size-7 shrink-0 place-items-center rounded-md text-xs font-bold">₩</span>
          <span v-if="!title" class="hidden truncate text-sm font-semibold sm:inline">돈 대시보드</span>
        </button>
      </div>
      <div class="flex shrink-0 items-center gap-0.5">
        <slot name="extra" />
        <Button
          v-for="n in nav" :key="n.name" variant="ghost" size="icon" :aria-label="n.label" :aria-current="route.name === n.name ? 'page' : undefined"
          :class="route.name === n.name && 'bg-muted'" @click="router.push({ name: n.name })"
        ><span class="relative"><component :is="n.icon" class="size-4" /><span v-if="dotOf(n.name)" class="bg-destructive ring-background absolute -top-1 -right-1 size-2 rounded-full ring-2" aria-label="새 소식" /></span></Button>
        <Button variant="ghost" size="icon" aria-label="다크 모드" @click="toggleDark()"><Sun v-if="isDark" class="size-4" /><Moon v-else class="size-4" /></Button>
        <Button variant="ghost" size="icon" aria-label="로그아웃" @click="logout"><LogOut class="size-4" /></Button>
      </div>
    </div>
  </header>
</template>
