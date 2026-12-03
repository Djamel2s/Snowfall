import { BarChart3, Bell, CalendarDays, FileText, Globe, Mail, Search, Shield, Star, Ticket, Users, Zap, type LucideIcon } from 'lucide-react'
import { alienColors, type WorkflowLook } from './api'

// Apparence d'un workflow : la couleur et la forme de sa constellation (les
// symboles servent au flocon, gardé pour une autre entité).

export const GLYPHS: Record<WorkflowLook['glyph'], LucideIcon> = {
  star: Star,
  mail: Mail,
  file: FileText,
  search: Search,
  chart: BarChart3,
  zap: Zap,
  bell: Bell,
  users: Users,
  calendar: CalendarDays,
  shield: Shield,
  ticket: Ticket,
  globe: Globe,
}

/** Sans emblème choisi : une couleur stable, tirée de l'identifiant (jamais au hasard à chaque affichage). */
export function lookOf(look: WorkflowLook | undefined, seed: string): WorkflowLook {
  if (look) return look
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return { color: alienColors[hash % alienColors.length]!, style: 'cristal', glyph: 'star', shape: 'rond' }
}
