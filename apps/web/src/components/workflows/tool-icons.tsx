import { Code2, Globe, ImagePlus, Plug } from 'lucide-react'
import type { ReactNode } from 'react'
import type { WorkflowTool } from '../../lib/api'

/** Icône de chaque outil seul d'un workflow (schéma, studio). */
export const TOOL_ICON: Record<WorkflowTool, ReactNode> = {
  web_search: <Globe size={18} />,
  code_interpreter: <Code2 size={18} />,
  image_generation: <ImagePlus size={18} />,
  mcp: <Plug size={18} />,
}
