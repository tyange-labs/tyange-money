import type { Router } from "vue-router";
import { usePermissions } from "@/stores/permissions";

/** 길을 잃었을 때(권한 없는 화면) 보낼 화면 순서 */
const LANDING = ["dashboard", "checklist", "ledger", "payments", "analysis", "calendar", "settings"];

/** 라우트 이름의 화면을 이 키로 열 수 있는가: 라우트 `meta.requires`(권한 중 하나)를 `can`으로 묻는다. */
export function canOpenRoute(router: Router, name: string): boolean {
  if (!router.hasRoute(name)) return false;
  return usePermissions().canAny(router.resolve({ name }).meta.requires);
}

export const landingRoute = (router: Router): string | null => LANDING.find((n) => canOpenRoute(router, n)) ?? null;
