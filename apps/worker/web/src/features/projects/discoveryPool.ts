import type { DiscoveryResponse } from "../../api";

export type DiscoveryPool = DiscoveryResponse["items"][number]["pool"];

export const DISCOVERY_POOL_LABELS = {
  recommended: "编辑推荐",
  verified: "口碑佳作",
  hot: "近期热门",
  new: "新鲜上架",
  underexposed: "小众发掘",
} as const satisfies Record<DiscoveryPool, string>;
