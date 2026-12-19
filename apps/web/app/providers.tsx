"use client";

import type { PropsWithChildren } from "react";
import { useLayoutEffect } from "react";

export function AppProviders({ children }: PropsWithChildren) {
  useLayoutEffect(() => {
    document.documentElement.dataset.zTheme = "light";
  }, []);
  return children;
}
