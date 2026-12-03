import {
  siAirtable,
  siAsana,
  siBox,
  siBuildkite,
  siCalendly,
  siClickup,
  siCloudflare,
  siFigma,
  siGithub,
  siGmail,
  siGoogle,
  siGooglecalendar,
  siGooglechat,
  siGoogledocs,
  siGoogledrive,
  siGooglesheets,
  siGoogleslides,
  siHubspot,
  siHuggingface,
  siJira,
  siLinear,
  siMiro,
  siNeon,
  siNetlify,
  siNotion,
  siPostman,
  siPrisma,
  siSentry,
  siStackoverflow,
  siStripe,
  siSupabase,
  siTodoist,
  siVercel,
  siWolfram,
  siZapier,
  siZoom,
  type SimpleIcon,
} from 'simple-icons'

import microsoft from '../assets/connectors/microsoft.svg?raw'
import aws from '../assets/connectors/aws.svg?raw'
import exa from '../assets/connectors/exa.svg?raw'

// Logos officiels des connecteurs, sans fond :
// - Simple Icons (CC0) : le tracé officiel, à la couleur de la marque ;
// - Lobe Icons (MIT, v1.102.0) : logos en couleurs absents de Simple Icons
//   (Microsoft, AWS, Exa). Fichiers du dépôt, relus (aucun script ni lien) ;
// - sinon (Slack, Canva, monday.com… : ni dans l'un ni dans l'autre) : l'initiale,
//   à la couleur de la marque.
const colorLogos: Record<string, string> = { microsoft, aws, exa }

const icons: Record<string, SimpleIcon> = {
  airtable: siAirtable,
  asana: siAsana,
  box: siBox,
  buildkite: siBuildkite,
  calendly: siCalendly,
  clickup: siClickup,
  cloudflare: siCloudflare,
  figma: siFigma,
  github: siGithub,
  gmail: siGmail,
  google: siGoogle,
  googlecalendar: siGooglecalendar,
  googlechat: siGooglechat,
  googledocs: siGoogledocs,
  googledrive: siGoogledrive,
  googlesheets: siGooglesheets,
  googleslides: siGoogleslides,
  hubspot: siHubspot,
  huggingface: siHuggingface,
  jira: siJira,
  linear: siLinear,
  miro: siMiro,
  neon: siNeon,
  netlify: siNetlify,
  notion: siNotion,
  postman: siPostman,
  prisma: siPrisma,
  sentry: siSentry,
  stackoverflow: siStackoverflow,
  stripe: siStripe,
  supabase: siSupabase,
  todoist: siTodoist,
  vercel: siVercel,
  wolfram: siWolfram,
  zapier: siZapier,
  zoom: siZoom,
}

/**
 * Couleur du logo : celle de la marque, sauf si elle est trop sombre pour un fond
 * sombre (GitHub, Notion, Vercel…) : alors la couleur du texte (lisible dans les
 * deux thèmes).
 */
function ink(hex: string) {
  const value = Number.parseInt(hex.replace('#', ''), 16)
  const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255]
  return 0.299 * r + 0.587 * g + 0.114 * b < 70 ? 'currentColor' : `#${hex.replace('#', '')}`
}

export default function ConnectorLogo({ icon, color, name, size = 28, image }: { icon: string | null; color: string; name: string; size?: number; /** Photo choisie par un administrateur : remplace le logo. */ image?: string | null }) {
  if (image) {
    return (
      <span className="connector-logo" aria-hidden="true">
        <img src={image} alt="" width={size} height={size} />
      </span>
    )
  }
  const colored = icon ? colorLogos[icon] : undefined
  if (colored) {
    // SVG du dépôt (pas une donnée utilisateur) : inséré tel quel pour que ses parties
    // en currentColor suivent la couleur du texte.
    return <span className="connector-logo connector-logo-inline" aria-hidden="true" style={{ fontSize: size }} dangerouslySetInnerHTML={{ __html: colored }} />
  }
  const found = icon ? icons[icon] : undefined
  return (
    <span className="connector-logo" aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size} height={size} role="img">
        {found ? (
          <path d={found.path} fill={ink(found.hex)} />
        ) : (
          <text x="12" y="19" textAnchor="middle" fontSize="20" fontWeight="800" fill={ink(color)} fontFamily="system-ui, sans-serif">
            {name.slice(0, 1).toUpperCase()}
          </text>
        )}
      </svg>
    </span>
  )
}
