import { BaseProvider, getOpenAILikeModel } from '~/lib/modules/llm/base-provider';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';
import type { LanguageModelV1 } from 'ai';

/**
 * Forjinn provider.
 *
 * Exposes exactly two curated, company-hosted models — "Fast" and "Powerful" — both backed by
 * vLLM OpenAI-compatible endpoints. Endpoints and (optional) keys are supplied by the operator
 * through environment variables, so end users never need to provide an API key (free to use):
 *
 *   FORJINN_FAST_API_BASE_URL      e.g. https://vllm-fast.internal/v1
 *   FORJINN_FAST_API_KEY           optional (vLLM may run without auth)
 *   FORJINN_FAST_MODEL             upstream model id served by vLLM, e.g. "Qwen/Qwen2.5-7B-Instruct"
 *
 *   FORJINN_POWERFUL_API_BASE_URL  e.g. https://vllm-powerful.internal/v1
 *   FORJINN_POWERFUL_API_KEY       optional
 *   FORJINN_POWERFUL_MODEL         upstream model id, e.g. "Qwen/Qwen2.5-72B-Instruct"
 *
 * The user-facing model name ("forjinn-fast" / "forjinn-powerful") is intentionally decoupled from
 * the real upstream model id, so the operator can swap models without changing the UI.
 */
export default class ForjinnProvider extends BaseProvider {
  name = 'Forjinn';
  getApiKeyLink = undefined;

  // Nominal keys (used for provider settings + dynamic-model cache identity).
  config = {
    baseUrlKey: 'FORJINN_FAST_API_BASE_URL',
    apiTokenKey: 'FORJINN_FAST_API_KEY',
  };

  staticModels: ModelInfo[] = [
    {
      name: 'forjinn-fast',
      label: 'Fast',
      provider: 'Forjinn',
      maxTokenAllowed: 32000,
    },
    {
      name: 'forjinn-powerful',
      label: 'Powerful',
      provider: 'Forjinn',
      maxTokenAllowed: 131072,
    },
  ];

  private _resolveTierConfig(
    model: string,
    env: Record<string, string>,
  ): { baseUrl?: string; apiKey?: string; upstreamModel: string } {
    const isPowerful = model === 'forjinn-powerful';
    const prefix = isPowerful ? 'FORJINN_POWERFUL' : 'FORJINN_FAST';

    const baseUrl = env[`${prefix}_API_BASE_URL`] || process?.env?.[`${prefix}_API_BASE_URL`];
    const apiKey = env[`${prefix}_API_KEY`] || process?.env?.[`${prefix}_API_KEY`];

    // Upstream model id served by the vLLM endpoint. Falls back to the display name if unset.
    const upstreamModel = env[`${prefix}_MODEL`] || process?.env?.[`${prefix}_MODEL`] || model;

    return { baseUrl, apiKey, upstreamModel };
  }

  getModelInstance(options: {
    model: string;
    serverEnv: Env;
    apiKeys?: Record<string, string>;
    providerSettings?: Record<string, IProviderSetting>;
  }): LanguageModelV1 {
    const { model, serverEnv } = options;
    const env = this.convertEnvToRecord(serverEnv);

    let { baseUrl, apiKey } = this._resolveTierConfig(model, env);
    const { upstreamModel } = this._resolveTierConfig(model, env);

    if (!baseUrl) {
      throw new Error(
        `Missing configuration for Forjinn provider: set FORJINN_FAST_API_BASE_URL / FORJINN_POWERFUL_API_BASE_URL`,
      );
    }

    // Allow localhost endpoints to be reached from inside Docker.
    baseUrl = this.resolveDockerUrl(baseUrl, env);

    /*
     * vLLM servers started without --api-key ignore the Authorization header; send a placeholder
     * so the OpenAI SDK is satisfied when no key is configured.
     */
    apiKey = apiKey || 'EMPTY';

    return getOpenAILikeModel(baseUrl, apiKey, upstreamModel);
  }
}
