import type { Plugin, PluginInput } from "@opencode-ai/plugin";
import { CONFIG } from "./config.js";

export { CONFIG } from "./config.js";
export * from "./types.js";

const injectedSessions = new Set<string>();

export const ContinuityPlugin: Plugin = async (ctx: PluginInput) => {
  const { directory } = ctx;

  return {
    "chat.message": async (input, output) => {
      const isFirstMessage = !injectedSessions.has(input.sessionID);

      if (isFirstMessage) {
        injectedSessions.add(input.sessionID);
        // TODO: Inject context pack from store
      }
    },

    event: async (input: { event: { type: string; properties?: unknown } }) => {
      const { event } = input;

      if (event.type === "message.updated") {
        const props = event.properties as Record<string, unknown> | undefined;
        const info = props?.info as { role?: string; finish?: boolean; tokens?: unknown } | undefined;

        if (info?.role === "assistant" && info?.finish) {
          // TODO: Check token usage and trigger snapshot if threshold exceeded
        }
      }

      if (event.type === "session.deleted") {
        const props = event.properties as Record<string, unknown> | undefined;
        const sessionInfo = props?.info as { id?: string } | undefined;
        if (sessionInfo?.id) {
          injectedSessions.delete(sessionInfo.id);
        }
      }
    },

    "experimental.session.compacting": async (input, output) => {
      // TODO: Inject preservation context before compaction
    },
  };
};
