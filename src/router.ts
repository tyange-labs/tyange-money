import { createRouter, createWebHistory } from "vue-router";

declare module "vue-router" {
  interface RouteMeta {
    /** 공개 화면(로그인 전에도 연다) */
    public?: boolean;
    /** 이 화면을 열려면 가져야 하는 권한(`자원:동작`) 중 하나. 없으면 로그인만 하면 연다. */
    requires?: string[];
  }
}
import { useAuth } from "@/stores/auth";
import { isChunkLoadError, shouldReloadForChunk } from "@/lib/chunkError";
import { landingRoute } from "@/lib/access";
import { usePermissions } from "@/stores/permissions";

export const router = createRouter({
  history: createWebHistory(),
  // 화면을 옮기면 맨 위에서 시작한다(뒤로 가기는 브라우저가 기억한 위치로).
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0, left: 0 },
  routes: [
    { path: "/", name: "dashboard", component: () => import("@/pages/DashboardPage.vue"), meta: { requires: ["kpi:read", "calendar:spend", "calendar:income", "calendar:loan", "calendar:fixed", "calendar:card"] } },
    { path: "/payments", name: "payments", component: () => import("@/pages/PaymentsPage.vue"), meta: { requires: ["payments:read"] } },
    { path: "/ledger", name: "ledger", component: () => import("@/pages/LedgerPage.vue"), meta: { requires: ["payments:read", "kpi:read"] } },
    { path: "/calendar", name: "calendar", component: () => import("@/pages/CalendarPage.vue"), meta: { requires: ["calendar:spend", "calendar:income", "calendar:loan", "calendar:fixed", "calendar:card"] } },
    { path: "/checklist", name: "checklist", component: () => import("@/pages/ChecklistPage.vue"), meta: { requires: ["checklist:read"] } },
    { path: "/analysis", name: "analysis", component: () => import("@/pages/AnalysisPage.vue"), meta: { requires: ["analysis:read"] } },
    { path: "/reports", name: "reports", component: () => import("@/pages/ReportsPage.vue"), meta: { requires: ["reports:read"] } },
    { path: "/reports/:id", name: "report", component: () => import("@/pages/ReportDetailPage.vue"), meta: { requires: ["reports:read"] } },
    { path: "/budgets", name: "budgets", component: () => import("@/pages/BudgetsPage.vue"), meta: { requires: ["budgets:read", "budgets:write", "plan:write"] } },
    { path: "/budgets/fixed", name: "budget-fixed", component: () => import("@/pages/FixedPage.vue"), meta: { requires: ["plan:write"] } },
    { path: "/budgets/loans", name: "budget-loans", component: () => import("@/pages/LoansPage.vue"), meta: { requires: ["plan:write"] } },
    { path: "/settings", name: "settings", component: () => import("@/pages/SettingsPage.vue"), meta: { requires: ["history:read", "plan:write"] } },
    { path: "/plan", redirect: "/budgets" }, // 돈 계획은 예산 화면으로 합쳤다(예전 주소는 그대로 열린다)
    { path: "/no-access", name: "no-access", component: () => import("@/pages/NoAccessPage.vue") },
    { path: "/login", name: "login", component: () => import("@/pages/LoginPage.vue"), meta: { public: true } },
  ],
});

// 배포 뒤 옛 탭에서 화면 조각을 못 받으면(이동이 조용히 멈춘다) 그 주소로 새로 불러온다.
const RELOAD_KEY = "chunk-reload-at";
function reloadFor(url: string) {
  let last: number | null = null;
  try { last = Number(sessionStorage.getItem(RELOAD_KEY)) || null; } catch { /* 저장소가 막혀도 한 번은 시도한다 */ }
  if (!shouldReloadForChunk(Date.now(), last)) return;
  try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch { /* 무시 */ }
  window.location.assign(url);
}
router.onError((error, to) => { if (isChunkLoadError(error)) reloadFor(to.fullPath); });
if (typeof window !== "undefined") window.addEventListener("vite:preloadError", (e) => { e.preventDefault(); reloadFor(window.location.pathname + window.location.search); });

/** 한가할 때 다른 화면 조각을 미리 받아 둔다 — 첫 이동이 빨라지고, 그 뒤 배포가 일어나도 이미 받은 조각은 계속 쓴다. */
export function prefetchRoutes() {
  const run = () => { for (const r of router.getRoutes()) { const c = r.components?.default; if (typeof c === "function") void (c as () => Promise<unknown>)().catch(() => {}); } };
  const idle = (window as unknown as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback;
  if (idle) idle(run); else setTimeout(run, 1500);
}

router.beforeEach(async (to) => {
  const auth = useAuth();
  if (!to.meta.public && !auth.loggedIn) return { name: "login", query: { next: to.fullPath } };
  if (to.name === "login") return auth.loggedIn ? { name: "dashboard" } : undefined;
  if (to.meta.public || !auth.loggedIn) return;
  // 로그인한 뒤에는 이 키의 권한을 알아야 어느 화면이든 열 수 있다. 권한이 없는 화면은 열 수 있는 첫 화면으로 보낸다.
  const perms = usePermissions();
  if (!perms.loaded) {
    try { await perms.load(); } catch { return; /* 서버가 안 받으면 화면이 오류를 보여 준다 */ }
  }
  if (to.name === "no-access" || perms.canAny(to.meta.requires)) return;
  const next = landingRoute(router);
  return next && next !== to.name ? { name: next } : { name: "no-access" };
});
