import type { ColorPreset } from "../types/editor";

export type FilterCategory = "Dasar" | "Retro & Vintage" | "Sinematik" | "Estetik";

export interface FilterSpec {
  id: ColorPreset;
  name: string;
  category: FilterCategory;
  shaderIndex: number;
  swatchGradient: string;
  buildCss: (intensity: number) => string | undefined;
}

export const FILTER_CATEGORIES: ("Semua" | FilterCategory)[] = [
  "Semua",
  "Dasar",
  "Retro & Vintage",
  "Sinematik",
  "Estetik",
];

function lerp(base: number, target: number, t: number): number {
  return base + (target - base) * t;
}

export const FILTER_CATALOG: FilterSpec[] = [
  {
    id: "none",
    name: "Original",
    category: "Dasar",
    shaderIndex: 0,
    swatchGradient: "from-zinc-700 to-zinc-800",
    buildCss: () => undefined,
  },
  {
    id: "vibrant",
    name: "Vibrant",
    category: "Dasar",
    shaderIndex: 1,
    swatchGradient: "from-rose-500 to-amber-400",
    buildCss: (t) =>
      `saturate(${lerp(1, 1.32, t).toFixed(2)}) contrast(${lerp(1, 1.07, t).toFixed(2)}) brightness(${lerp(1, 1.02, t).toFixed(2)})`,
  },
  {
    id: "warm",
    name: "Warm",
    category: "Dasar",
    shaderIndex: 2,
    swatchGradient: "from-amber-500 to-orange-700",
    buildCss: (t) =>
      `saturate(${lerp(1, 1.18, t).toFixed(2)}) contrast(${lerp(1, 1.05, t).toFixed(2)}) sepia(${(0.16 * t).toFixed(2)})`,
  },
  {
    id: "crisp",
    name: "Crisp",
    category: "Dasar",
    shaderIndex: 3,
    swatchGradient: "from-sky-400 to-slate-600",
    buildCss: (t) =>
      `contrast(${lerp(1, 1.16, t).toFixed(2)}) brightness(${lerp(1, 1.02, t).toFixed(2)}) saturate(${lerp(1, 1.12, t).toFixed(2)})`,
  },
  {
    id: "cool",
    name: "Cool",
    category: "Dasar",
    shaderIndex: 4,
    swatchGradient: "from-cyan-500 to-blue-700",
    buildCss: (t) =>
      `saturate(${lerp(1, 0.94, t).toFixed(2)}) contrast(${lerp(1, 1.06, t).toFixed(2)}) hue-rotate(${(8 * t).toFixed(1)}deg)`,
  },
  {
    id: "vintage",
    name: "Vintage 70s",
    category: "Retro & Vintage",
    shaderIndex: 5,
    swatchGradient: "from-amber-700 to-stone-700",
    buildCss: (t) =>
      `sepia(${(0.36 * t).toFixed(2)}) contrast(${lerp(1, 0.92, t).toFixed(2)}) brightness(${lerp(1, 1.05, t).toFixed(2)}) saturate(${lerp(1, 0.82, t).toFixed(2)})`,
  },
  {
    id: "kodak",
    name: "Kodak Film",
    category: "Retro & Vintage",
    shaderIndex: 6,
    swatchGradient: "from-yellow-600 to-amber-800",
    buildCss: (t) =>
      `contrast(${lerp(1, 1.1, t).toFixed(2)}) saturate(${lerp(1, 1.14, t).toFixed(2)}) sepia(${(0.18 * t).toFixed(2)}) brightness(${lerp(1, 1.02, t).toFixed(2)})`,
  },
  {
    id: "vhs",
    name: "VHS Retro",
    category: "Retro & Vintage",
    shaderIndex: 7,
    swatchGradient: "from-fuchsia-700 to-indigo-800",
    buildCss: (t) =>
      `contrast(${lerp(1, 0.9, t).toFixed(2)}) brightness(${lerp(1, 1.06, t).toFixed(2)}) saturate(${lerp(1, 0.84, t).toFixed(2)}) hue-rotate(${(-10 * t).toFixed(1)}deg)`,
  },
  {
    id: "sepia",
    name: "Classic Sepia",
    category: "Retro & Vintage",
    shaderIndex: 8,
    swatchGradient: "from-amber-800 to-stone-900",
    buildCss: (t) =>
      `sepia(${(0.85 * t).toFixed(2)}) contrast(${lerp(1, 1.05, t).toFixed(2)}) brightness(${lerp(1, 0.98, t).toFixed(2)})`,
  },
  {
    id: "cinematic",
    name: "Teal & Orange",
    category: "Sinematik",
    shaderIndex: 9,
    swatchGradient: "from-teal-600 to-orange-600",
    buildCss: (t) =>
      `contrast(${lerp(1, 1.14, t).toFixed(2)}) saturate(${lerp(1, 1.12, t).toFixed(2)}) hue-rotate(${(-6 * t).toFixed(1)}deg) brightness(${lerp(1, 0.98, t).toFixed(2)})`,
  },
  {
    id: "moody",
    name: "Moody Dark",
    category: "Sinematik",
    shaderIndex: 10,
    swatchGradient: "from-slate-800 to-zinc-950",
    buildCss: (t) =>
      `saturate(${lerp(1, 0.7, t).toFixed(2)}) contrast(${lerp(1, 1.18, t).toFixed(2)}) brightness(${lerp(1, 0.9, t).toFixed(2)})`,
  },
  {
    id: "noir",
    name: "Noir B&W",
    category: "Sinematik",
    shaderIndex: 11,
    swatchGradient: "from-zinc-400 to-zinc-950",
    buildCss: (t) =>
      `grayscale(${t.toFixed(2)}) contrast(${lerp(1, 1.26, t).toFixed(2)}) brightness(${lerp(1, 0.97, t).toFixed(2)})`,
  },
  {
    id: "golden",
    name: "Golden Hour",
    category: "Estetik",
    shaderIndex: 12,
    swatchGradient: "from-amber-400 to-rose-500",
    buildCss: (t) =>
      `sepia(${(0.24 * t).toFixed(2)}) saturate(${lerp(1, 1.24, t).toFixed(2)}) brightness(${lerp(1, 1.04, t).toFixed(2)}) contrast(${lerp(1, 1.04, t).toFixed(2)})`,
  },
  {
    id: "pastel",
    name: "Pastel Soft",
    category: "Estetik",
    shaderIndex: 13,
    swatchGradient: "from-pink-300 to-sky-300",
    buildCss: (t) =>
      `contrast(${lerp(1, 0.88, t).toFixed(2)}) brightness(${lerp(1, 1.08, t).toFixed(2)}) saturate(${lerp(1, 0.88, t).toFixed(2)})`,
  },
  {
    id: "cyber",
    name: "Cyber Neon",
    category: "Estetik",
    shaderIndex: 14,
    swatchGradient: "from-violet-600 to-cyan-500",
    buildCss: (t) =>
      `contrast(${lerp(1, 1.16, t).toFixed(2)}) saturate(${lerp(1, 1.28, t).toFixed(2)}) hue-rotate(${(14 * t).toFixed(1)}deg)`,
  },
];

const FILTER_MAP = new Map<string, FilterSpec>(
  FILTER_CATALOG.map((item) => [item.id, item])
);

export function getFilterSpec(id?: string | null): FilterSpec {
  if (!id) return FILTER_CATALOG[0];
  return FILTER_MAP.get(id) ?? FILTER_CATALOG[0];
}

export function buildCssFilterString(
  preset?: ColorPreset | string | null,
  intensity = 1
): string | undefined {
  const spec = getFilterSpec(preset);
  if (spec.id === "none") return undefined;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(intensity) ? intensity : 1));
  if (clamped <= 0.01) return undefined;
  return spec.buildCss(clamped);
}
