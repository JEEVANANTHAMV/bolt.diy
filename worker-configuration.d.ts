interface Env {
  RUNNING_IN_DOCKER: Settings;
  DEFAULT_NUM_CTX: Settings;
  ANTHROPIC_API_KEY: string;
  OPENAI_API_KEY: string;
  GROQ_API_KEY: string;
  HuggingFace_API_KEY: string;
  OPEN_ROUTER_API_KEY: string;
  OLLAMA_API_BASE_URL: string;
  OPENAI_LIKE_API_KEY: string;
  OPENAI_LIKE_API_BASE_URL: string;
  OPENAI_LIKE_API_MODELS: string;
  TOGETHER_API_KEY: string;
  TOGETHER_API_BASE_URL: string;
  DEEPSEEK_API_KEY: string;
  LMSTUDIO_API_BASE_URL: string;
  GOOGLE_GENERATIVE_AI_API_KEY: string;
  MISTRAL_API_KEY: string;
  XAI_API_KEY: string;
  PERPLEXITY_API_KEY: string;
  AWS_BEDROCK_CONFIG: string;

  // Forjinn curated models (vLLM OpenAI-compatible). Listed here so bindings.sh forwards them
  // to the app as Cloudflare bindings inside Docker (where .env.local is not present).
  FORJINN_FAST_API_BASE_URL: string;
  FORJINN_FAST_API_KEY: string;
  FORJINN_FAST_MODEL: string;
  FORJINN_POWERFUL_API_BASE_URL: string;
  FORJINN_POWERFUL_API_KEY: string;
  FORJINN_POWERFUL_MODEL: string;
}
