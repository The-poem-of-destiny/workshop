import { BookOpen, Code2, Compass } from "lucide-react";
export const PREVIEW_KINDS = ["worldbook", "regex", "start"] as const;
export const PREVIEW_KIND_META = {
  worldbook: {
    label: "世界书",
    short: "世界书",
    unit: "条",
    Icon: BookOpen,
    color: "text-[color-mix(in_srgb,var(--kind-worldbook)_72%,#f2f0eb)]",
    iconColor: "text-kind-worldbook",
  },
  regex: {
    label: "正则",
    short: "正则",
    unit: "条",
    Icon: Code2,
    color: "text-[color-mix(in_srgb,var(--kind-regex)_72%,#f2f0eb)]",
    iconColor: "text-kind-regex",
  },
  start: {
    label: "开局设定",
    short: "开局",
    unit: "项",
    Icon: Compass,
    color: "text-[color-mix(in_srgb,var(--kind-start)_72%,#f2f0eb)]",
    iconColor: "text-kind-start",
  },
};
