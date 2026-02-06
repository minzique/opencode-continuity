import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import type { ContinuityConfig } from "./types.js";

const CONFIG_DIR = join(homedir(), ".config", "opencode");
const CONFIG_FILES = [
  join(CONFIG_DIR, "continuity.jsonc"),
  join(CONFIG_DIR, "continuity.json"),
];

const ConfigSchema = z.object({
  tokenBudget: z.number().min(500).max(32000).default(4000),
  compactionThreshold: z.number().min(0.1).max(0.95).default(0.75),
  snapshotCooldownMs: z.number().min(10000).max(300000).default(60000),
  maxSnapshotAgeDays: z.number().min(1).max(90).default(7),
  maxPatternAgeDays: z.number().min(7).max(365).default(90),
  dedupeThreshold: z.number().min(0.7).max(0.99).default(0.92),
  embeddingProvider: z.enum(["local", "openai", "ollama"]).default("local"),
  dbPath: z.string().default(join(homedir(), ".opencode", "continuity.db")),
});

const DEFAULTS: ContinuityConfig = {
  tokenBudget: 4000,
  compactionThreshold: 0.75,
  snapshotCooldownMs: 60000,
  maxSnapshotAgeDays: 7,
  maxPatternAgeDays: 90,
  dedupeThreshold: 0.92,
  embeddingProvider: "local",
  dbPath: join(homedir(), ".opencode", "continuity.db"),
};

function stripJsoncComments(content: string): string {
  return content.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function loadConfigFromFile(): Partial<ContinuityConfig> {
  for (const path of CONFIG_FILES) {
    if (existsSync(path)) {
      try {
        const content = readFileSync(path, "utf-8");
        const json = stripJsoncComments(content);
        return JSON.parse(json);
      } catch {
        continue;
      }
    }
  }
  return {};
}

export function loadConfig(): ContinuityConfig {
  const fileConfig = loadConfigFromFile();
  const merged = { ...DEFAULTS, ...fileConfig };
  const result = ConfigSchema.safeParse(merged);

  if (!result.success) {
    console.warn("[continuity] Invalid config, using defaults:", result.error.message);
    return DEFAULTS;
  }

  return result.data;
}

export const CONFIG = loadConfig();
