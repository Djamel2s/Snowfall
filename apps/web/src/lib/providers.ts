import type { ProviderId } from './api'
import anthropic from '../assets/providers/anthropic.svg'
import google from '../assets/providers/google.svg'
import local from '../assets/providers/local.svg'
import mistral from '../assets/providers/mistral.svg'
import openai from '../assets/providers/openai.svg'
import custom from '../assets/providers/custom.svg'
import groq from '../assets/providers/groq.svg'
import deepseek from '../assets/providers/deepseek.svg'
import xai from '../assets/providers/xai.svg'
import openrouter from '../assets/providers/openrouter.svg'
import together from '../assets/providers/together.svg'
import fireworks from '../assets/providers/fireworks.svg'
import cerebras from '../assets/providers/cerebras.svg'
import deepinfra from '../assets/providers/deepinfra.svg'
import huggingface from '../assets/providers/huggingface.svg'
import sambanova from '../assets/providers/sambanova.svg'
import moonshot from '../assets/providers/moonshot.svg'
import scaleway from '../assets/providers/scaleway.svg'
import { providerLabels } from './provider-labels'

// Logos officiels, sans fond : Lobe Icons (MIT, v1.102.0) ; Scaleway : Simple Icons (CC0).
const logos: Record<ProviderId, string> = {
  mistral,
  openai,
  anthropic,
  google,
  groq,
  deepseek,
  xai,
  openrouter,
  together,
  fireworks,
  cerebras,
  deepinfra,
  huggingface,
  sambanova,
  moonshot,
  scaleway,
  local,
  custom,
}

export const providerMeta = Object.fromEntries(
  (Object.keys(logos) as ProviderId[]).map((id) => [id, { label: providerLabels[id], logo: logos[id] }]),
) as Record<ProviderId, { label: string; logo: string }>
