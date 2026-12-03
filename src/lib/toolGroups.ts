import type { PublicTool } from "../types";

export interface ToolVariantItem {
  tool: PublicTool;
  tabLabel: string;
  subLabel?: string;
}

export interface ToolDisplayEntry {
  key: string;
  groupTitle?: string;
  variants: ToolVariantItem[];
}

interface GroupSpec {
  key: string;
  groupTitle: string;
  variants: Array<{ slug: string; tabLabel: string; subLabel?: string }>;
}

const TOOL_GROUPS: GroupSpec[] = [
  {
    key: "group:rustdesk-official",
    groupTitle: "RustDesk",
    variants: [
      { slug: "rustdesk-win", tabLabel: "RustDesk", subLabel: "Windows" },
      { slug: "rustdesk-apk", tabLabel: "RustDesk", subLabel: "Android (APK)" },
    ],
  },
  {
    key: "group:winbox",
    groupTitle: "MikroTik WinBox",
    variants: [
      { slug: "winbox", tabLabel: "WinBox 4" },
      { slug: "winbox3", tabLabel: "WinBox 3" },
    ],
  },
  {
    key: "group:winrar",
    groupTitle: "WinRAR (x64)",
    variants: [
      { slug: "winrar", tabLabel: "WinRAR (x64)", subLabel: "EN" },
      { slug: "winrar-vn", tabLabel: "WinRAR (x64)", subLabel: "VI" },
    ],
  },
  {
    key: "group:chrome",
    groupTitle: "Google Chrome",
    variants: [
      { slug: "chrome", tabLabel: "Google Chrome", subLabel: "Offline" },
      { slug: "chrome-web", tabLabel: "Google Chrome", subLabel: "Web" },
    ],
  },
  {
    key: "group:coccoc",
    groupTitle: "Cốc Cốc",
    variants: [
      { slug: "coccoc", tabLabel: "Cốc Cốc", subLabel: "Offline" },
      { slug: "coccoc-web", tabLabel: "Cốc Cốc", subLabel: "Web" },
    ],
  },
  {
    key: "group:brave",
    groupTitle: "Brave Browser",
    variants: [
      { slug: "brave", tabLabel: "Brave Browser", subLabel: "Offline" },
      { slug: "brave-web", tabLabel: "Brave Browser", subLabel: "Web" },
    ],
  },
  {
    key: "group:firefox",
    groupTitle: "Mozilla Firefox",
    variants: [
      { slug: "firefox", tabLabel: "Mozilla Firefox", subLabel: "Offline" },
      { slug: "firefox-web", tabLabel: "Mozilla Firefox", subLabel: "Web" },
    ],
  },
  {
    key: "group:edge",
    groupTitle: "Microsoft Edge",
    variants: [
      { slug: "edge", tabLabel: "Microsoft Edge", subLabel: "Offline" },
      { slug: "edge-web", tabLabel: "Microsoft Edge", subLabel: "Web" },
    ],
  },
  {
    key: "group:windows-cleanup",
    groupTitle: "Windows Cleanup",
    variants: [
      { slug: "windows-cleanup", tabLabel: "Win 10/11" },
      { slug: "xoaracw7", tabLabel: "Win 7" },
    ],
  },
];

const SLUG_TO_GROUP = new Map<string, GroupSpec>();
for (const group of TOOL_GROUPS) {
  for (const variant of group.variants) {
    SLUG_TO_GROUP.set(variant.slug, group);
  }
}

export function groupToolsForDisplay(tools: PublicTool[]): ToolDisplayEntry[] {
  const bySlug = new Map<string, PublicTool>();
  for (const tool of tools) {
    bySlug.set(tool.slug, tool);
  }

  const emittedGroups = new Set<string>();
  const entries: ToolDisplayEntry[] = [];

  for (const tool of tools) {
    const group = SLUG_TO_GROUP.get(tool.slug);
    if (!group) {
      entries.push({
        key: String(tool.id),
        variants: [{ tool, tabLabel: tool.name }],
      });
      continue;
    }

    if (emittedGroups.has(group.key)) {
      continue;
    }
    emittedGroups.add(group.key);

    const presentVariants: ToolVariantItem[] = [];
    for (const spec of group.variants) {
      const matched = bySlug.get(spec.slug);
      if (matched) {
        presentVariants.push({
          tool: matched,
          tabLabel: spec.tabLabel,
          subLabel: spec.subLabel,
        });
      }
    }

    if (presentVariants.length <= 1) {
      const single = presentVariants[0]?.tool ?? tool;
      entries.push({
        key: String(single.id),
        variants: [{ tool: single, tabLabel: single.name }],
      });
    } else {
      entries.push({
        key: group.key,
        groupTitle: group.groupTitle,
        variants: presentVariants,
      });
    }
  }

  return entries;
}
