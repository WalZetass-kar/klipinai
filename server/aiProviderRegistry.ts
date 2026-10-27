/**
 * Klipin AI - Multi-Provider AI Registry & Fallback Engine
 * Modular AI adapter supporting:
 * - Groq API (High throughput, free developer tier)
 * - OpenRouter API (Access to curated :free models like LLaMA 3.3, Gemini, DeepSeek)
 * - Google Gemini API (gemini-2.5-flash, gemini-3.8-flash)
 * - Custom / Self-Hosted Local Adapter (OpenAI-compatible, e.g. Ollama, vLLM)
 * 
 * Includes strict FREE-ONLY mode guard, capabilities inspection, and graceful fallbacks.
 */

import { GoogleGenAI } from '@google/genai';
import { scrubSensitiveLogText, logger } from './config';

export type AIProviderId = 'groq' | 'openrouter' | 'gemini' | 'custom';

export interface AIModelInfo {
  id: string;
  name: string;
  provider: AIProviderId;
  isFree: boolean;
  contextWindow: number;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
  supportsToolCalling: boolean;
  recommendedFor: ('orchestration' | 'brief_parsing' | 'caption_generation' | 'vision_analysis')[];
}

export interface AIProviderConfig {
  id: AIProviderId;
  name: string;
  enabled: boolean;
  apiKey?: string;
  baseUrl?: string;
  priority: number; // 1 = highest priority
  defaultModel: string;
}

export interface AIExecutionOptions {
  task: 'orchestration' | 'brief_parsing' | 'caption_generation' | 'vision_analysis';
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  freeOnly?: boolean;
  preferredProvider?: AIProviderId;
  preferredModel?: string;
  timeoutMs?: number;
  multimodalImageBase64?: { data: string; mimeType: string };
}

export interface AIExecutionResult {
  text: string;
  parsedJSON?: any;
  providerUsed: AIProviderId;
  modelUsed: string;
  latencyMs: number;
  isFreeTier: boolean;
}

// Built-in catalog of verified models (with clear distinction of free-tier accessibility)
export const VERIFIED_MODELS_CATALOG: AIModelInfo[] = [
  // 1. Groq Models (Fast & Generous Free Dev Tier)
  {
    id: 'llama-3.3-70b-versatile',
    name: 'LLaMA 3.3 70B Versatile (Groq)',
    provider: 'groq',
    isFree: true,
    contextWindow: 128000,
    supportsStructuredOutput: true,
    supportsVision: false,
    supportsToolCalling: true,
    recommendedFor: ['orchestration', 'brief_parsing', 'caption_generation'],
  },
  {
    id: 'llama-3.1-8b-instant',
    name: 'LLaMA 3.1 8B Instant (Groq)',
    provider: 'groq',
    isFree: true,
    contextWindow: 128000,
    supportsStructuredOutput: true,
    supportsVision: false,
    supportsToolCalling: true,
    recommendedFor: ['caption_generation', 'orchestration'],
  },
  {
    id: 'mixtral-8x7b-32768',
    name: 'Mixtral 8x7B (Groq)',
    provider: 'groq',
    isFree: true,
    contextWindow: 32768,
    supportsStructuredOutput: true,
    supportsVision: false,
    supportsToolCalling: false,
    recommendedFor: ['caption_generation'],
  },

  // 2. OpenRouter Verified Free Models (:free suffix)
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    name: 'LLaMA 3.3 70B Instruct (OpenRouter Free)',
    provider: 'openrouter',
    isFree: true,
    contextWindow: 128000,
    supportsStructuredOutput: true,
    supportsVision: false,
    supportsToolCalling: true,
    recommendedFor: ['orchestration', 'brief_parsing', 'caption_generation'],
  },
  {
    id: 'google/gemini-2.0-flash-exp:free',
    name: 'Gemini 2.0 Flash Exp (OpenRouter Free)',
    provider: 'openrouter',
    isFree: true,
    contextWindow: 1000000,
    supportsStructuredOutput: true,
    supportsVision: true,
    supportsToolCalling: true,
    recommendedFor: ['orchestration', 'brief_parsing', 'caption_generation', 'vision_analysis'],
  },
  {
    id: 'deepseek/deepseek-r1:free',
    name: 'DeepSeek R1 Reasoning (OpenRouter Free)',
    provider: 'openrouter',
    isFree: true,
    contextWindow: 64000,
    supportsStructuredOutput: true,
    supportsVision: false,
    supportsToolCalling: false,
    recommendedFor: ['orchestration', 'brief_parsing'],
  },
  {
    id: 'qwen/qwen-2.5-72b-instruct:free',
    name: 'Qwen 2.5 72B Instruct (OpenRouter Free)',
    provider: 'openrouter',
    isFree: true,
    contextWindow: 32768,
    supportsStructuredOutput: true,
    supportsVision: false,
    supportsToolCalling: true,
    recommendedFor: ['caption_generation', 'brief_parsing'],
  },

  // 3. Google Gemini Models
  {
    id: 'gemini-2.5-flash',
    name: 'Google Gemini 2.5 Flash',
    provider: 'gemini',
    isFree: true, // Included in Google AI Studio free tier limits
    contextWindow: 1000000,
    supportsStructuredOutput: true,
    supportsVision: true,
    supportsToolCalling: true,
    recommendedFor: ['orchestration', 'brief_parsing', 'caption_generation', 'vision_analysis'],
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Google Gemini 3.8 Flash (High Throughput)',
    provider: 'gemini',
    isFree: true,
    contextWindow: 1000000,
    supportsStructuredOutput: true,
    supportsVision: true,
    supportsToolCalling: true,
    recommendedFor: ['orchestration', 'brief_parsing', 'caption_generation', 'vision_analysis'],
  },

  // 4. Custom Local / Self-Hosted Adapter
  {
    id: 'local-default',
    name: 'Local / Self-Hosted LLM (Ollama/vLLM)',
    provider: 'custom',
    isFree: true,
    contextWindow: 32768,
    supportsStructuredOutput: true,
    supportsVision: false,
    supportsToolCalling: false,
    recommendedFor: ['orchestration', 'caption_generation'],
  },
];

/**
 * Universal OpenAI-compatible chat completion invoker
 */
async function callOpenAICompatibleEndpoint(params: {
  endpointUrl: string;
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
}): Promise<{ text: string; latencyMs: number }> {
  const { endpointUrl, apiKey, model, messages, temperature = 0.3, jsonMode = false, timeoutMs = 15000, extraHeaders = {} } = params;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startTime = Date.now();

  try {
    const bodyPayload: any = {
      model,
      messages,
      temperature,
    };
    if (jsonMode) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': 'KlipinAI-Orchestrator/1.0',
        ...extraHeaders,
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startTime;
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} (${res.statusText}): ${errBody.slice(0, 300)}`);
    }

    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content || '';
    if (!text) {
      throw new Error('Endpoint mengembalikan respons teks kosong.');
    }
    return { text, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Main AI Provider Registry Class
 */
export class AIProviderRegistry {
  private static instance: AIProviderRegistry;
  private providersConfig: Map<AIProviderId, AIProviderConfig> = new Map();

  private constructor() {
    this.initDefaultConfigs();
  }

  public static getInstance(): AIProviderRegistry {
    if (!AIProviderRegistry.instance) {
      AIProviderRegistry.instance = new AIProviderRegistry();
    }
    return AIProviderRegistry.instance;
  }

  private initDefaultConfigs() {
    this.providersConfig.set('groq', {
      id: 'groq',
      name: 'Groq Cloud API',
      enabled: Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'MY_GROQ_API_KEY'),
      apiKey: process.env.GROQ_API_KEY,
      baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
      priority: 1, // Default primary free provider
      defaultModel: 'llama-3.3-70b-versatile',
    });

    this.providersConfig.set('openrouter', {
      id: 'openrouter',
      name: 'OpenRouter API',
      enabled: Boolean(process.env.OPENROUTER_API_KEY),
      apiKey: process.env.OPENROUTER_API_KEY,
      baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
      priority: 2,
      defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    });

    this.providersConfig.set('gemini', {
      id: 'gemini',
      name: 'Google Gemini AI',
      enabled: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      apiKey: process.env.GEMINI_API_KEY,
      priority: 3,
      defaultModel: 'gemini-2.5-flash',
    });

    this.providersConfig.set('custom', {
      id: 'custom',
      name: 'Custom / Local LLM',
      enabled: false,
      baseUrl: 'http://127.0.0.1:11434/v1/chat/completions',
      priority: 4,
      defaultModel: 'local-default',
    });
  }

  public updateProviderConfig(id: AIProviderId, updates: Partial<AIProviderConfig>) {
    const existing = this.providersConfig.get(id);
    if (existing) {
      this.providersConfig.set(id, { ...existing, ...updates });
    }
  }

  public getProviderConfig(id: AIProviderId): AIProviderConfig | undefined {
    return this.providersConfig.get(id);
  }

  public getAllConfigs(): AIProviderConfig[] {
    return Array.from(this.providersConfig.values()).sort((a, b) => a.priority - b.priority);
  }

  public getAvailableModels(freeOnly = false, includeAllCatalog = false): AIModelInfo[] {
    return VERIFIED_MODELS_CATALOG.filter((m) => {
      if (freeOnly && !m.isFree) return false;
      if (includeAllCatalog) return true;
      const prov = this.providersConfig.get(m.provider);
      return prov && prov.enabled;
    });
  }

  public getAllCatalogModels(): AIModelInfo[] {
    return [...VERIFIED_MODELS_CATALOG];
  }

  /**
   * Tests connection to a specific provider without storing or logging secrets
   */
  public async testConnection(
    providerId: AIProviderId,
    testApiKeyOrOptions?: string | { apiKey?: string; baseUrl?: string; customEndpoint?: string; model?: string },
    testBaseUrl?: string,
    testModel?: string
  ): Promise<{ success: boolean; latencyMs: number; message: string; modelUsed: string }> {
    let key = '';
    let url = '';
    let model = '';

    if (typeof testApiKeyOrOptions === 'object' && testApiKeyOrOptions !== null) {
      key = testApiKeyOrOptions.apiKey || '';
      url = testApiKeyOrOptions.baseUrl || testApiKeyOrOptions.customEndpoint || '';
      model = testApiKeyOrOptions.model || '';
    } else {
      key = testApiKeyOrOptions || '';
      url = testBaseUrl || '';
      model = testModel || '';
    }

    const config = this.providersConfig.get(providerId);
    key = key || config?.apiKey || '';
    url = url || config?.baseUrl || '';
    model = model || config?.defaultModel || 'default';

    if (providerId !== 'custom' && (!key || key.includes('••••') || key === 'MY_GROQ_API_KEY' || key === 'MY_GEMINI_API_KEY')) {
      return {
        success: false,
        latencyMs: 0,
        message: `API Key untuk provider ${providerId} belum dikonfigurasi.`,
        modelUsed: model,
      };
    }

    const testPrompt = 'Jawab hanya dengan kata: "READY".';

    try {
      if (providerId === 'gemini') {
        const ai = new GoogleGenAI({
          apiKey: key,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const startTime = Date.now();
        const res = await ai.models.generateContent({
          model: model.startsWith('gemini') ? model : 'gemini-2.5-flash',
          contents: testPrompt,
        });
        const latencyMs = Date.now() - startTime;
        return {
          success: true,
          latencyMs,
          message: `Koneksi Gemini berhasil (${res.text?.trim() || 'OK'}).`,
          modelUsed: model,
        };
      }

      // Groq / OpenRouter / Custom
      const targetUrl = url || (providerId === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions');
      const extraHeaders: Record<string, string> = {};
      if (providerId === 'openrouter') {
        extraHeaders['HTTP-Referer'] = 'https://klipinai.local';
        extraHeaders['X-Title'] = 'Klipin AI Video Studio';
      }

      const { text, latencyMs } = await callOpenAICompatibleEndpoint({
        endpointUrl: targetUrl,
        apiKey: key,
        model,
        messages: [{ role: 'user', content: testPrompt }],
        temperature: 0.1,
        timeoutMs: 8000,
        extraHeaders,
      });

      return {
        success: true,
        latencyMs,
        message: `Koneksi ${providerId} berhasil. Respons: "${text.trim().slice(0, 30)}".`,
        modelUsed: model,
      };
    } catch (err: any) {
      return {
        success: false,
        latencyMs: 0,
        message: `Koneksi gagal: ${err.message}`,
        modelUsed: model,
      };
    }
  }

  /**
   * Executes AI task across active providers in priority order,
   * strictly enforcing the FREE-ONLY guarantee when enabled.
   */
  public async execute(options: AIExecutionOptions): Promise<AIExecutionResult> {
    const {
      task,
      prompt,
      systemInstruction,
      temperature = 0.3,
      freeOnly = false,
      preferredProvider,
      preferredModel,
      timeoutMs = 15000,
      multimodalImageBase64,
    } = options;

    // Filter available models
    let candidateModels = VERIFIED_MODELS_CATALOG.filter((m) => {
      if (freeOnly && !m.isFree) return false;
      if (multimodalImageBase64 && !m.supportsVision) return false;
      const prov = this.providersConfig.get(m.provider);
      return prov && prov.enabled && (prov.apiKey || prov.id === 'custom');
    });

    if (preferredProvider) {
      candidateModels = candidateModels.sort((a, b) => (a.provider === preferredProvider ? -1 : 1));
    }
    if (preferredModel) {
      candidateModels = candidateModels.sort((a, b) => (a.id === preferredModel ? -1 : 1));
    }

    // Sort by provider priority
    candidateModels.sort((a, b) => {
      const pA = this.providersConfig.get(a.provider)?.priority ?? 99;
      const pB = this.providersConfig.get(b.provider)?.priority ?? 99;
      return pA - pB;
    });

    if (candidateModels.length === 0) {
      throw new Error(
        freeOnly
          ? 'Tidak ada AI Provider gratis yang aktif. Harap konfigurasikan Groq API Key atau OpenRouter API Key di Pengaturan.'
          : 'Tidak ada AI Provider yang aktif atau terkonfigurasi. Harap periksa API Key Anda di Pengaturan.'
      );
    }

    const errors: string[] = [];

    // Attempt candidates in sequence (graceful fallback)
    for (const modelInfo of candidateModels) {
      const provConfig = this.providersConfig.get(modelInfo.provider)!;
      const apiKey = provConfig.apiKey || '';

      try {
        // A. Google Gemini Provider
        if (modelInfo.provider === 'gemini') {
          const ai = new GoogleGenAI({
            apiKey,
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
          });

          const contents: any[] = [];
          if (multimodalImageBase64) {
            contents.push({ inlineData: multimodalImageBase64 });
          }
          if (systemInstruction) {
            contents.push(`[SISTEM]: ${systemInstruction}\n\n`);
          }
          contents.push(prompt);

          const startTime = Date.now();
          const response = await ai.models.generateContent({
            model: modelInfo.id,
            contents,
            config: {
              temperature,
              responseMimeType: 'application/json',
            },
          });
          const latencyMs = Date.now() - startTime;
          const text = response.text || '';

          let parsedJSON: any;
          try {
            parsedJSON = JSON.parse(text);
          } catch {
            const jsonMatch = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
            if (jsonMatch) parsedJSON = JSON.parse(jsonMatch[0]);
          }

          return {
            text,
            parsedJSON,
            providerUsed: 'gemini',
            modelUsed: modelInfo.id,
            latencyMs,
            isFreeTier: modelInfo.isFree,
          };
        }

        // B. OpenAI-Compatible Providers (Groq, OpenRouter, Custom)
        const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
        if (systemInstruction) {
          messages.push({ role: 'system', content: systemInstruction });
        }
        messages.push({ role: 'user', content: prompt });

        const extraHeaders: Record<string, string> = {};
        if (modelInfo.provider === 'openrouter') {
          extraHeaders['HTTP-Referer'] = 'https://klipinai.local';
          extraHeaders['X-Title'] = 'Klipin AI Video Studio';
        }

        const endpoint = provConfig.baseUrl || (modelInfo.provider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions');

        const { text, latencyMs } = await callOpenAICompatibleEndpoint({
          endpointUrl: endpoint,
          apiKey,
          model: modelInfo.id,
          messages,
          temperature,
          jsonMode: true,
          timeoutMs,
          extraHeaders,
        });

        let parsedJSON: any;
        try {
          parsedJSON = JSON.parse(text);
        } catch {
          const jsonMatch = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
          if (jsonMatch) parsedJSON = JSON.parse(jsonMatch[0]);
        }

        return {
          text,
          parsedJSON,
          providerUsed: modelInfo.provider,
          modelUsed: modelInfo.id,
          latencyMs,
          isFreeTier: modelInfo.isFree,
        };
      } catch (err: any) {
        const errMsg = `[${modelInfo.provider}/${modelInfo.id}] ${err.message}`;
        logger.warn(`AI Provider fallback triggered: ${errMsg}`);
        errors.push(errMsg);
        continue;
      }
    }

    throw new Error(
      `Semua provider AI yang tersedia (${candidateModels.map((m) => m.id).join(', ')}) gagal merespons. Detail: ${errors.join('; ')}`
    );
  }
}

export const aiRegistry = AIProviderRegistry.getInstance();
