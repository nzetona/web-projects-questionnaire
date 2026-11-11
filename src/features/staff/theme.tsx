"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

const STORAGE_KEY = "staff-theme";

export type StaffTheme = "light" | "dark";

const listeners = new Set<() => void>();

function storedTheme(): StaffTheme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "dark" || value === "light") return value;
  } catch {
    return null;
  }
  return null;
}

function preferredTheme(): StaffTheme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onMedia = () => listener();
  media.addEventListener("change", onMedia);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", onMedia);
    window.removeEventListener("storage", listener);
  };
}

function snapshot(): StaffTheme {
  return storedTheme() ?? preferredTheme();
}

function notify() {
  for (const listener of listeners) listener();
}

export function applyStaffTheme(theme: StaffTheme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

export function ThemeToggle() {
  const t = useTranslations("staff");
  const theme = useSyncExternalStore(subscribe, snapshot, () => "light" as const);

  useEffect(() => {
    applyStaffTheme(theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      document.documentElement.classList.remove("dark");
    };
  }, []);

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The class still switches for this visit.
    }
    applyStaffTheme(next);
    notify();
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={t("theme")}
      onClick={toggle}
    >
      {theme === "dark" ? <Sun /> : <Moon />}
    </Button>
  );
}
