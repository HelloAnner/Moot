import {
  createProvider,
  envApiKeyAuth,
  type Api,
  type Model,
  type Models,
  type MutableModels,
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { stream as openAICompletionsStream, streamSimple as openAICompletionsStreamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { config } from "../config.js";

export interface ResolvedModelRuntime {
  models: Models;
  model: Model<Api>;
  apiKey?: string;
  label: string;
}

function buildCustomOpenAIModel(baseUrl: string, modelId: string, providerId = "custom-openai"): Model<"openai-completions"> {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return {
    id: modelId,
    name: modelId,
    api: "openai-completions",
    provider: providerId,
    baseUrl: cleanBase,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 8192,
    compat: {
      supportsStore: false,
      maxTokensField: "max_tokens",
      supportsStrictMode: false,
      supportsMidConvoSystemMessages: true,
    },
  };
}

let cachedRuntime: ResolvedModelRuntime | null = null;

export async function resolveMootModel(): Promise<ResolvedModelRuntime> {
  if (cachedRuntime) return cachedRuntime;

  const models: MutableModels = builtinModels();

  // 1. Explicit custom OpenAI-compatible endpoint (MOOT_LLM_BASE_URL or LLM_BASE_URL + API key)
  const customBase = config.llm.baseUrl;
  const customKey = config.llm.apiKey || process.env.DEEPSEEK_API_KEY || "";
  const customModelId = config.llm.model || config.llm.defaultModelName;

  if (config.llm.provider && config.llm.model) {
    const builtIn = models.getModel(config.llm.provider, config.llm.model);
    if (builtIn) {
      cachedRuntime = {
        models,
        model: builtIn,
        apiKey: config.llm.apiKey || undefined,
        label: `${builtIn.provider}/${builtIn.id}`,
      };
      return cachedRuntime;
    }
  }

  // 2. If user explicitly configured LLM_BASE_URL + LLM_API_KEY + LLM_MODEL_NAME (e.g. DeepSeek / OpenAI-compatible gateway)
  if (customBase && customKey && customModelId && !config.llm.provider) {
    const customModel = buildCustomOpenAIModel(customBase, customModelId, "moot-openai-compat");
    const customProvider = createProvider({
      id: "moot-openai-compat",
      name: "Moot OpenAI Compatible",
      baseUrl: customModel.baseUrl,
      auth: {
        apiKey: envApiKeyAuth("Moot LLM API key", ["MOOT_LLM_API_KEY", "LLM_API_KEY", "DEEPSEEK_API_KEY"]),
      },
      models: [customModel],
      api: {
        stream: openAICompletionsStream as any,
        streamSimple: openAICompletionsStreamSimple as any,
      },
    });
    models.setProvider(customProvider);
    cachedRuntime = {
      models,
      model: customModel,
      apiKey: customKey,
      label: `openai-compat/${customModel.id}`,
    };
    return cachedRuntime;
  }

  // 3. Google Gemini 3.x / latest if GEMINI_API_KEY is available
  if (process.env.GEMINI_API_KEY) {
    const gemini =
      models.getModel("google", "gemini-3.5-flash") ||
      models.getModel("google", "gemini-3.5-flash-lite") ||
      models.getModel("google", "gemini-flash-latest") ||
      models.getModels("google")[0];
    if (gemini) {
      cachedRuntime = {
        models,
        model: gemini,
        apiKey: process.env.GEMINI_API_KEY,
        label: `${gemini.provider}/${gemini.id}`,
      };
      return cachedRuntime;
    }
  }

  // Fallback to any available builtin provider (Anthropic -> OpenAI -> DeepSeek -> OpenRouter -> Kimi)
  const preferred: Array<[string, string[]]> = [
    ["anthropic", ["claude-sonnet-4-5", "claude-sonnet-4-0", "claude-3-7-sonnet-latest"]],
    ["openai", ["gpt-4.1", "gpt-4o"]],
    ["deepseek", ["deepseek-flash", "deepseek-v4-pro"]],
    ["openrouter", ["~anthropic/claude-sonnet-latest", "anthropic/claude-sonnet-4"]],
    ["kimi-coding", ["kimi-for-coding", "k3"]],
  ];

  const available = await models.getAvailable();
  const availableProviders = new Set(available.map((m) => m.provider));

  for (const [provider, candidates] of preferred) {
    if (!availableProviders.has(provider)) continue;
    for (const modelId of candidates) {
      const m = models.getModel(provider, modelId);
      if (m) {
        cachedRuntime = { models, model: m, label: `${m.provider}/${m.id}` };
        return cachedRuntime;
      }
    }
    const first = available.find((m) => m.provider === provider);
    if (first) {
      cachedRuntime = { models, model: first, label: `${first.provider}/${first.id}` };
      return cachedRuntime;
    }
  }

  if (available.length > 0) {
    const first = available[0];
    cachedRuntime = { models, model: first, label: `${first.provider}/${first.id}` };
    return cachedRuntime;
  }

  throw new Error(
    "未检测到可用的 LLM API Key，请配置 GEMINI_API_KEY、LLM_API_KEY+LLM_BASE_URL+LLM_MODEL_NAME、DEEPSEEK_API_KEY 或 ANTHROPIC_API_KEY。"
  );
}

export function resetResolvedModelCache(): void {
  cachedRuntime = null;
}
