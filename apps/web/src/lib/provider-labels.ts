import type { ProviderId } from './api'

export const providerLabels: Record<ProviderId, string> = {
  mistral: 'Mistral',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  groq: 'Groq',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  openrouter: 'OpenRouter',
  together: 'Together AI',
  fireworks: 'Fireworks',
  cerebras: 'Cerebras',
  deepinfra: 'DeepInfra',
  huggingface: 'Hugging Face',
  sambanova: 'SambaNova',
  moonshot: 'Moonshot (Kimi)',
  scaleway: 'Scaleway',
  local: 'Local',
  custom: 'Personnalisé',
}
