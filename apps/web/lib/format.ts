import { BASE_CURRENCY, formatMoney as formatMoneyCents, type CourseLevel } from "@grslearning/shared";

const LEVEL_LABELS: Record<CourseLevel, string> = {
  BEGINNER: "Beginner",
  INTERMEDIATE: "Intermediate",
  ADVANCED: "Advanced",
  ALL_LEVELS: "All Levels",
};

export function levelLabel(level: CourseLevel): string {
  return LEVEL_LABELS[level];
}

/** Base-currency (AUD) amount in dollars -> "A$1,234.00". */
export function formatAud(n: number): string {
  return formatMoney(n, BASE_CURRENCY);
}

/** Amount in dollars of `currency` -> "A$59.99", or "$59.99" for legacy USD
 *  rows. Use it for anything that carries its own currency (orders, ledger rows). */
export function formatMoney(n: number, currency: string): string {
  return formatMoneyCents(Math.round(n * 100), currency);
}

export function compactNumber(n: number): string {
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

export function formatDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.round((totalSec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function formatHoursFromMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Total course/lesson length from seconds. Rounding straight to minutes
 *  makes anything under 30s disappear as "0m", so under a minute is shown
 *  in seconds instead. */
export function formatDurationSec(totalSec: number): string {
  if (totalSec < 60) return `${Math.round(totalSec)}s`;
  return formatHoursFromMin(Math.round(totalSec / 60));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIdx]}`;
}

export function lessonTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function initials(name: string): string {
  return name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function relativeDate(iso: string): string {
  const then = new Date(iso).getTime();
  const days = Math.round((Date.now() - then) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} month${months > 1 ? "s" : ""} ago`;
  return `${Math.round(months / 12)} year${months >= 24 ? "s" : ""} ago`;
}

// Deterministic vibrant gradient from a seed string (for course/avatar art).
const palettes = [
  ["#6366f1", "#a855f7"],
  ["#0ea5e9", "#6366f1"],
  ["#ec4899", "#8b5cf6"],
  ["#f59e0b", "#ef4444"],
  ["#10b981", "#06b6d4"],
  ["#8b5cf6", "#ec4899"],
  ["#3b82f6", "#22d3ee"],
  ["#f43f5e", "#f59e0b"],
];

export function gradientFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const [a, b] = palettes[h % palettes.length];
  const angle = 110 + (h % 60);
  return `linear-gradient(${angle}deg, ${a}, ${b})`;
}
