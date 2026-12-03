import { CONNECTOR_CATALOG } from '../../api/src/mcp/catalog'
import { AGENT_TEMPLATES } from '../../api/src/templates/catalog'
import type { Locator, Page, Route } from '@playwright/test'

// Faux backend pour les tests d'écran : chaque appel /api/… reçoit une réponse
// fictive cohérente. Toute route inconnue répond 404 et est notée : un test
// peut ainsi vérifier qu'aucun appel imprévu n'a eu lieu.

const CORE_KEY_PROVIDERS = ['mistral', 'openai', 'anthropic', 'google']
const PRESETS = ['groq', 'deepseek', 'xai', 'openrouter', 'together', 'fireworks', 'cerebras', 'deepinfra', 'huggingface', 'sambanova', 'moonshot', 'scaleway']

export type MockOptions = {
  /** Fournisseurs préréglés (Groq, DeepSeek…) ouverts par l'organisation (fermés d'office). */
  allowedPresets?: string[]
  role?: 'owner' | 'admin' | 'member' | 'reader'
  /** Outils installés sur la plateforme (le reste est « non installé »). */
  platformTools?: string[]
  /** Réponse de l'assistant au prochain message (texte Markdown), ou selon le message envoyé. */
  answer?: string | ((content: string) => string)
  /** Outils de la réponse et leur coût (gardés avec elle, comme le serveur). */
  answerTools?: { calls: Record<string, number>; euros: number }
  /** Composants de maquette de l'organisation (bibliothèque). */
  designComponents?: { id: string; name: string; html: string; mine: boolean; canDelete: boolean; createdAt: string }[]
  /** Agents de l'organisation. */
  agents?: unknown[]
  /** Workflows déjà enregistrés. */
  workflows?: { id: string; name: string; definition: { steps: unknown[] } }[]
  /** Exécutions de workflow déjà faites (les plus récentes d'abord). */
  workflowRuns?: Record<string, unknown>[]
  /** Choix automatique (« ? ») : proposition du serveur pour un message (null : garder l'actuel). */
  pick?: (content: string) => { kind: 'agent'; agentId: string } | { kind: 'model'; selection: { provider: string; model: string } } | null
  /** Conversation existante à deux versions : branche affichée, et celle obtenue en changeant de version. */
  branches?: { title: string; shown: unknown[]; other: unknown[] }
  /**
   * Écriture à valider : le prochain message s'arrête sur une demande de
   * validation. waiting : une conversation existante a déjà une réponse en pause
   * (reconnexion).
   */
  approval?: { waiting?: boolean; warning?: boolean; exposure?: boolean; team?: boolean }
  /** Voix locale installée (dictée et lecture). */
  voice?: boolean
  /** Outils activés par l'organisation (défaut : base de connaissances). */
  orgTools?: string[]
  /** Un serveur MCP en mode OAuth (connexion personnelle). */
  mcpOAuth?: boolean
  /** Connecteurs déjà ajoutés (sinon : aucun, ou celui de mcpOAuth). */
  mcpServers?: { id: string; name: string; status: string; auth: string; kind: string; url: string; tools: { name: string; title: string | null; description?: string; access: string }[] }[]
  /** Donnée sensible dans le message : bascule en local, ou refus (aucun modèle local). */
  sensitive?: 'local' | 'blocked'
  /** Thème des préférences (défaut : sombre). */
  theme?: 'system' | 'dark' | 'light'
  /** Réponse coupée (marquée inachevée) ; ce texte est la suite renvoyée par « continuer ». */
  continuation?: string
  /** Réponse du modèle comparé (régénération). */
  compareAnswer?: string
  /** « Mes fichiers » : fichiers déjà envoyés. */
  files?: { id: string; name: string; kind: 'document' | 'image'; mediaType: string; size: number; messageId: string; createdAt: string; conversationId: string }[]
  /** Préréglages déjà enregistrés. */
  presets?: { id: string; name: string; settings: Record<string, unknown>; createdAt: string }[]
  /** Réponse qui cherche sur le web, lit une page et cite ses sources (activité gardée). */
  research?: boolean
  /** Réponse dont la recherche web n'a rien renvoyé. */
  emptySearch?: boolean
  /** Réponse qui cite un document de la base (ouvrir au passage, signaler). */
  documentAnswer?: boolean
  /** Réponse qui crée une image (outil generate_image), rattachée à la réponse. */
  imageAnswer?: boolean
  /** La dernière réponse a produit des documents Office et un PDF. */
  officeAnswer?: boolean
  /** Bases déjà dans la bibliothèque (access : view = partagée en lecture). */
  knowledgeBases?: { id: string; name: string | null; access?: 'owner' | 'edit' | 'view'; mine?: boolean; confidential?: boolean }[]
  /** Fournisseurs pour lesquels l'organisation autorise les clés personnelles. */
  personalKeys?: string[]
  /** Fournisseurs personnalisés déjà ajoutés par un administrateur. */
  customProviders?: { id: string; name: string; baseUrl: string; hint: string | null }[]
  /** Ma consommation du mois (jauge) : dépensé, budget (null : illimité), fixé pour moi. */
  usage?: { spent: number; budget: number | null; custom?: boolean }
  /** « Ma consommation » juste après la migration : ni tarifs, ni budget, ni détail au jour près. */
  usageFresh?: boolean
  /** Contexte des conversations (cercle près du bouton d'envoi). */
  context?: { tokens: number; summarized?: number; forgotten?: number }
}

const DOC_SOURCE = { n: 1, sourceId: 'doc-1', name: 'Politique de déplacements.pdf', url: null, base: 'agent', section: 'Hôtels', page: 4, excerpt: 'Le plafond de nuit d’hôtel est de 120 € à Paris et 90 € en région, petit-déjeuner compris.' }
const DOC_PASSAGES = [
  { text: 'Cette politique s’applique à tous les déplacements professionnels.', heading: 'Champ', page: 1 },
  { text: 'Le train est privilégié pour les trajets de moins de quatre heures.', heading: 'Transport', page: 2 },
  { text: 'Le plafond de nuit d’hôtel est de 120 € à Paris et 90 € en région, petit-déjeuner compris. Au-delà, l’accord du manager est requis.', heading: 'Hôtels', page: 4 },
]

/** Icône servie par Snowfall pour lemonde.fr ; les autres sites n'en ont pas (initiale). */
const FAVICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAMElEQVR4nGNgiDoBR/9hAJ8gaarhGohVDdFAvGoQlyTVCA0keJ001cihNBqsQypYAWF86nQX0wxzAAAAAElFTkSuQmCC', 'base64')

const RESEARCH_SOURCES = [
  { n: 1, sourceId: 'https://www.lemonde.fr/sport/ballon-or-2026', name: 'L’Anglais Harry Kane remporte le Ballon d’or 2026', url: 'https://www.lemonde.fr/sport/ballon-or-2026', base: 'web', excerpt: 'Avec 73 buts en club et en sélection, l’attaquant du Bayern Munich succède à Rodri. Il devance Kylian Mbappé et Lamine Yamal.' },
  { n: 2, sourceId: 'https://www.uefa.com/news/kane-season', name: 'Kane : une saison record avec le Bayern', url: 'https://www.uefa.com/news/kane-season', base: 'web', excerpt: 'Meilleur buteur de Bundesliga pour la troisième saison consécutive, 14 buts en Ligue des champions.' },
]
const RESEARCH_ALSO = [{ n: 3, sourceId: 'https://fr.wikipedia.org/wiki/Ballon_d%27or', name: 'Ballon d’or — Wikipédia', url: 'https://fr.wikipedia.org/wiki/Ballon_d%27or', base: 'web', excerpt: 'Le Ballon d’or est une récompense attribuée chaque année.' }]
const RESEARCH_STEPS = [
  { id: 'w1', name: 'web_search', status: 'done', summary: 'Ballon d’or 2026 vainqueur', startedAt: 1_000, endedAt: 2_400, found: [1, 2, 3] },
  { id: 'w2', name: 'read_webpage', status: 'done', summary: 'L’Anglais Harry Kane remporte le Ballon d’or 2026', startedAt: 2_500, endedAt: 4_100, found: [1] },
]
const RESEARCH_ANSWER = 'Harry Kane a remporté le Ballon d’or 2026 [1]. Il a inscrit 73 buts sur la saison, dont 14 en Ligue des champions [1][2].'

const APPROVAL = { id: 'a-1', stepId: 's-1', tool: 'save_to_knowledge', title: 'Enregistrer une note', detail: 'Wifi invités : Snowfall-Guest' }
const sse = (events: [string, unknown][]) => events.map(([event, data]) => `event: ${event}
data: ${JSON.stringify(data)}

`).join('')

/** Agent fictif (profil complet, comme le renvoie l'API). */
/**
 * Menu « ⋯ » d'une ligne, d'une tuile ou d'une fiche : l'ouvre (par le nom de
 * l'élément) et choisit une action. Une suppression demande un second clic
 * (« Confirmer ») : confirm le fait.
 */
export async function menuAction(scope: Page | Locator, name: string, action: string | RegExp, options: { confirm?: boolean } = {}) {
  await scope.getByRole('button', { name: `Plus d'actions : ${name}`, exact: true }).click()
  // Le menu s'ouvre au premier plan, rendu au niveau de la page (hors du panneau).
  const page = 'page' in scope ? scope.page() : scope
  const menu = page.getByRole('menu', { name: `Plus d'actions : ${name}`, exact: true })
  // Nom exact : « Retirer » ne doit pas choisir « Retirer la photo ».
  const exact = typeof action === 'string'
  await menu.getByRole('menuitem', { name: action, exact }).or(menu.getByRole('menuitemcheckbox', { name: action, exact })).first().click()
  if (options.confirm) await menu.getByRole('menuitem', { name: 'Confirmer' }).click()
}

export function fakeAgent(name: string, options: { mine?: boolean; tools?: string[]; color?: string; provider?: string; model?: string } = {}) {
  return {
    id: `agent-${name.toLowerCase().replace(/[^a-z]/g, '')}`,
    name,
    avatar: { kind: 'alien', color: options.color ?? 'sky', eyes: 'classic', accessory: 'none' },
    instructions: `Tu es ${name}.`,
    provider: options.provider ?? 'mistral',
    model: options.model ?? 'mistral-small-latest',
    tools: options.tools ?? ['search_knowledge'],
    mcpServers: [],
    createdBy: options.mine ? 'u-1' : 'u-2',
    canEdit: Boolean(options.mine),
    canShare: Boolean(options.mine),
  }
}

const now = '2026-10-17T08:00:00.000Z'
const ORG = '11111111-1111-4111-8111-111111111111'

export async function mockApi(page: Page, options: MockOptions = {}) {
  const role = options.role ?? 'admin'
  const unknown: string[] = []
  const feedbackCalls: { messageId: string; rating: 'up' | 'down' | null; comment?: string; share?: boolean }[] = []
  // Qualité des agents : un cas proposé (partagé par un collègue), puis ceux qu'on ajoute.
  const qualityCases: { id: string; status: 'proposed' | 'active'; origin: 'feedback' | 'manual'; question: string; comment: string | null; rubric: string | null; createdAt: string }[] = [
    { id: 'case-1', status: 'proposed', origin: 'feedback', question: 'Combien de jours de congés ?', comment: 'Il manque la source.', rubric: null, createdAt: '2026-10-17T08:00:00.000Z' },
  ]
  const qualityVersions: { id: string; version: number; instructions: string; source: string; score: { passed: number; total: number; mean: number } | null; createdAt: string }[] = [
    { id: 'v-1', version: 1, instructions: 'Tu es Juriste.', source: 'edit', score: null, createdAt: '2026-10-17T08:00:00.000Z' },
  ]
  const appliedProposals: string[] = []
  // Atelier : exemples (un sur trois en test), modèles entraînés.
  const decisionExamples: { id: string; text: string; label: string; split: 'train' | 'test'; createdAt: string }[] = []
  const decisionModels: { id: string; version: number; status: string; deployable: boolean; metrics: unknown; createdAt: string }[] = []
  const decisionCalls: string[] = []
  const schedules: Record<string, unknown>[] = []
  // Workflows : enregistrés, lancés (une exécution par lancement), modèles du catalogue.
  const workflows: { id: string; name: string; definition: { steps: unknown[] }; createdAt?: string; updatedAt?: string }[] = structuredClone(options.workflows ?? [])
  const workflowSaves: { method: string; body: Record<string, unknown> }[] = []
  const workflowRuns: Record<string, unknown>[] = structuredClone(options.workflowRuns ?? [])
  const workflowTemplates = [
    { id: 'contrat-recu', name: 'Contrat reçu', description: 'Quand un contrat arrive : ses clauses à risque, puis un courriel de réponse.', trigger: 'knowledge', steps: [{ kind: 'agent', template: 'juriste-contrats', instruction: 'Analyse le contrat.' }, { kind: 'agent', template: 'redacteur', instruction: 'Rédige le courriel.' }] },
  ]
  const scheduleRuns: string[] = []
  const savedPreferences: { theme?: string; instructions?: string }[] = []
  const conversationPatches: Record<string, unknown>[] = []
  const pickCalls: string[] = []
  const continueCalls: string[] = []
  const forks: { from: string; to: string }[] = []
  const skills: { id: string; name: string; description: string; instructions: string; confidential: boolean; version: number; mine: boolean; canEdit: boolean; shared: boolean; files: { id: string; name: string; mediaType: string; size: number; createdAt: string; hasOriginal?: boolean }[]; updatedAt: string }[] = []
  const agentSaves: Record<string, unknown>[] = []
  const catalogAdds: Record<string, unknown>[] = []
  const emptyJsonBodies: string[] = []
  // Consommation et budgets : lectures de la jauge, budgets propres fixés par un administrateur.
  const usageReads = { count: 0 }
  const memberBudgets = new Map<string, number | null>()
  const budgetCalls: { userId: string; budget: number | null | 'default' }[] = []
  // Contexte des conversations : résumé fait par « Compacter ».
  const compactCalls: string[] = []
  const compacted = new Set<string>()
  const library = [...(options.files ?? [])]
  const designComponents = [...(options.designComponents ?? [])]
  const copies: string[] = []
  const regenerateCalls: { model?: { provider: string; model: string } }[] = []
  const branchCalls: string[] = []
  const versions = new Map<string, Record<string, unknown> & { id: string }>()
  const presets: { id: string; name: string; settings: Record<string, unknown>; createdAt: string }[] = [...(options.presets ?? [])]
  const conversations: { id: string; title: string; agentId: string | null; model: null; projectId: null; knowledge: { agent: boolean; project: boolean }; createdAt: string; updatedAt: string }[] = []
  const messages = new Map<string, { id: string; role: 'user' | 'assistant'; content: string; createdAt: string }[]>()
  let counter = 0
  const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
  let branchShown = options.branches?.shown
  let prompts = [{ id: 'p-shared', name: 'Résumé', content: 'Résume ce texte en 3 points.', shared: false, mine: false, canEdit: false, updatedAt: now }]
  // Droits fins : autorisations par ressource, groupes, annuaire.
  const access = new Map<string, unknown[]>()
  // Bibliothèque de connaissances : bases, dossiers, documents, rattachements.
  type MockBase = { id: string; name: string | null; confidential: boolean; access: 'owner' | 'edit' | 'view'; mine: boolean; icon?: string | null }
  // Projets créés pendant le parcours (création, photo).
  const projects: { id: string; name: string; icon: string | null; conversationCount: number; createdAt: string; updatedAt: string }[] = []
  const projectCalls: string[] = []
  const kbBases: MockBase[] = (options.knowledgeBases ?? []).map((base) => ({ confidential: false, access: 'owner' as const, mine: true, ...base }))
  const kbFolders: { id: string; baseId: string; parentId: string | null; name: string; createdAt: string }[] = []
  const kbSources: { id: string; baseId: string; folderId: string | null; kind: 'file' | 'link'; status: 'ready'; errorCode: null; name: string; url: string | null; mediaType: string | null; size: number; chunkCount: number; embeddingModel: null; createdAt: string; updatedAt: string }[] = []
  const kbLinks = new Map<string, string[]>()
  const kbCalls: string[] = []
  const accessCalls: { type: string; id: string; grants: unknown[] }[] = []
  const groups: { id: string; name: string; memberIds: string[] }[] = []
  const directory = [
    { userId: 'u-1', email: 'camille@polaris.example' },
    { userId: 'u-2', email: 'sami@polaris.example' },
    { userId: 'u-3', email: 'lea@polaris.example' },
  ]
  const temporaryIds = new Set<string>()
  // Connexions OAuth de l'utilisateur, par serveur (comme l'API : un administrateur
  // peut se connecter à un serveur encore en attente pour en choisir les outils).
  const mcpConnected = new Set<string>()
  let mcpConnecting = 'mcp-1'
  const approveCalls: { id: string; tools: { name: string; access: string }[] }[] = []
  const apiKeys: { id: string; name: string; prefix: string; createdBy: string; kind: 'api' | 'scim'; agentIds: string[]; expiresAt: string; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }[] = []
  const installedAgents: ReturnType<typeof fakeAgent>[] = []
  const templateInstalls: string[] = []
  const adminOverviewCalls: number[] = []
  const branding: { color: string | null; version: number; logo: { bytes: Buffer; type: string } | null } = { color: null, version: 1, logo: null }
  const brandingCalls: string[] = []
  const securityCalls: string[] = []
  const security = {
    retention: null as number | null,
    events: Array.from({ length: 60 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      occurredAt: new Date(Date.UTC(2026, 9, 30, 12, 0, 0) - index * 60_000).toISOString(),
      eventType: index === 1 ? 'security.malware_detected' : index % 3 ? 'message.create' : 'auth.login',
      outcome: index === 1 ? 'denied' : 'success',
      actorUserId: 'u-1',
      actorEmail: 'camille@polaris.example',
      targetType: 'conversation',
      targetId: `c-${index}`,
      ip: '10.0.0.7',
      details: index === 1 ? { signature: 'Eicar-Test-Signature' } : { model: 'mistral-small' },
    })),
  }
  let conversationCreates = 0
  // Créées par « Nouvelle conversation », rien d'envoyé encore.
  const unwritten = new Set<string>()
  const apiKeyCreates: { kind?: 'api' | 'scim'; name: string; agentIds?: string[]; expiresInDays: number }[] = []
  const audioCalls: { type: string; size: number }[] = []
  const speechCalls: string[] = []
  type MockServer = { id: string; name: string; status: string; auth: string; kind: string; url: string; hasToken?: boolean; catalogId?: string; tools: { name: string; title: string | null; description?: string; access: string }[]; icon?: string | null }
  const mcpServers: MockServer[] = options.mcpServers ? structuredClone(options.mcpServers) : options.mcpOAuth
    ? [{ id: 'mcp-1', name: 'Jira', status: 'approved', auth: 'oauth', kind: 'mcp', url: 'https://mcp.atlassian.com/v2/mcp', catalogId: 'atlassian', tools: [{ name: 'search_issues', title: null, access: 'read' }] }]
    : []
  const createdConnectors: unknown[] = []
  const savedSettings: Record<string, unknown>[] = []
  // Clés d'API des fournisseurs : comme l'API (indice seulement, jamais la clé ; « bad » : refusée).
  const modelKeys = { organization: new Map<string, string>(), personal: new Map<string, string>() }
  let personalKeyProviders = [...(options.personalKeys ?? [])]
  const keyCalls: string[] = []
  // Fournisseurs personnalisés (serveurs compatibles OpenAI) : adresse et indice pour un administrateur.
  const customProviders: { id: string; name: string; kind?: 'custom' | 'local'; baseUrl: string; hint: string | null; icon?: string | null }[] = [...(options.customProviders ?? [])]
  const providerCalls: string[] = []
  const previewCalls: string[] = []
  const isAdmin = () => role === 'admin' || role === 'owner'
  const keyStatus = () => ({
    custom: customProviders.map((item) => ({ id: item.id, name: item.name, kind: item.kind ?? 'custom', icon: item.icon ?? null, allowed: true, models: 2, ...(isAdmin() ? { baseUrl: item.baseUrl, hint: item.hint } : {}) })),
    providers: [...CORE_KEY_PROVIDERS, ...PRESETS].map((provider) => {
      // Comme l'API : les préréglés sont fermés d'office, sauf ceux ouverts par l'organisation.
      const allowed = CORE_KEY_PROVIDERS.includes(provider) || (options.allowedPresets ?? []).includes(provider)
      const personalAllowed = personalKeyProviders.includes(provider)
      const personal = modelKeys.personal.get(provider)
      const organization = modelKeys.organization.get(provider)
      const platform = provider === 'mistral'
      return {
        id: provider,
        allowed,
        personalAllowed,
        active: personal && personalAllowed ? 'personal' : organization ? 'organization' : platform ? 'platform' : null,
        platform,
        organization: organization ? (role === 'admin' || role === 'owner' ? { hint: organization, updatedAt: now } : {}) : null,
        personal: personal ? { hint: personal, updatedAt: now } : null,
      }
    }),
  })
  const oauthCallbacks: { state: string; code: string }[] = []
  let pendingQuestion: string | null = null
  let memories = [
    { id: 'm-1', content: 'Préfère des réponses en anglais', createdAt: now },
    { id: 'm-2', content: 'Travaille sur le dossier Orion', createdAt: now },
  ]
  let sharesById: { id: string; token: string; expiresAt: string; title: string; messages: unknown[] }[] = []
  const decisions: { approvalId: string; approved: boolean }[] = []
  let cancels = 0
  // Réponse en pause côté serveur (reconnexion), jusqu'à la décision ou l'arrêt.
  let waitingRun: { conversationId: string; question: string } | null = null
  if (options.approval?.waiting) {
    const conversationId = '00000000-0000-4000-8000-0000000000a1'
    conversations.push({ id: conversationId, title: 'Note wifi', agentId: null, model: null, projectId: null, knowledge: { agent: true, project: true }, createdAt: now, updatedAt: now })
    messages.set(conversationId, [])
    waitingRun = { conversationId, question: 'Retiens le wifi invités.' }
  }
  if (options.branches) {
    const conversationId = '00000000-0000-4000-8000-0000000000b1'
    conversations.push({ id: conversationId, title: options.branches.title, agentId: null, model: null, projectId: null, knowledge: { agent: true, project: true }, createdAt: now, updatedAt: now })
  }

  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace(/^\/api/, '')
    const method = request.method()
    const key = `${method} ${path}`

    if (method === 'GET' && path === '/knowledge/sources/doc-1/passages') return json(route, { name: DOC_SOURCE.name, passages: DOC_PASSAGES })

    // ---- Bibliothèque ----------------------------------------------------------------
    const baseView = (base: MockBase) => ({ id: base.id, name: base.name, icon: base.icon ?? null, confidential: base.confidential, access: base.access, mine: base.mine })
    if (key === 'GET /knowledge/bases') {
      return json(route, {
        bases: kbBases.map((base) => ({
          ...baseView(base),
          sourceCount: kbSources.filter((source) => source.baseId === base.id).length,
          shared: false,
          usedBy: [...kbLinks.entries()].filter(([, ids]) => ids.includes(base.id)).map(([owner]) => ({ kind: owner.startsWith('agents:') ? 'agent' : 'project', id: owner.split(':')[1] })),
          updatedAt: now,
        })),
      })
    }
    if (key === 'POST /knowledge/bases') {
      const base: MockBase = { id: id(), name: (request.postDataJSON() as { name: string }).name, confidential: false, access: 'owner', mine: true }
      kbBases.push(base)
      kbCalls.push(`create:${base.name}`)
      return json(route, { base: baseView(base) }, 201)
    }
    const kbBase = /^\/knowledge\/bases\/([^/]+)(\/[a-z]+)?$/.exec(path)
    if (kbBase) {
      const base = kbBases.find((item) => item.id === kbBase[1])
      if (!base) return json(route, { error: 'Not found' }, 404)
      const tail = kbBase[2] ?? ''
      if (method === 'GET' && !tail) {
        return json(route, { base: { ...baseView(base), embeddingModel: null, linksEnabled: true }, folders: kbFolders.filter((folder) => folder.baseId === base.id), sources: kbSources.filter((source) => source.baseId === base.id) })
      }
      if (method === 'PATCH' && !tail) {
        const body = request.postDataJSON() as { name?: string; confidential?: boolean; icon?: string | null }
        if (body.name !== undefined) base.name = body.name
        if (body.icon !== undefined) base.icon = body.icon
        if (body.confidential !== undefined) base.confidential = body.confidential
        kbCalls.push(`update:${JSON.stringify(body)}`)
        return json(route, { base: baseView(base) })
      }
      if (method === 'DELETE' && !tail) {
        kbBases.splice(kbBases.indexOf(base), 1)
        return route.fulfill({ status: 204 })
      }
      if (method === 'POST' && tail === '/folders') {
        const body = request.postDataJSON() as { name: string; parentId: string | null }
        const folder = { id: id(), baseId: base.id, parentId: body.parentId, name: body.name, createdAt: now }
        kbFolders.push(folder)
        return json(route, { folder }, 201)
      }
      if (method === 'POST' && tail === '/files') {
        const headers = request.headers()
        const source = { id: id(), baseId: base.id, folderId: headers['x-folder-id'] ?? null, kind: 'file' as const, status: 'ready' as const, errorCode: null, name: decodeURIComponent(headers['x-file-name'] ?? 'document'), url: null, mediaType: 'text/plain', size: 10, chunkCount: 1, embeddingModel: null, createdAt: now, updatedAt: now }
        kbSources.push(source)
        kbCalls.push(`file:${source.name}:${source.folderId ?? 'root'}`)
        return json(route, { source }, 202)
      }
      if (method === 'GET' && tail === '/access') return json(route, { grants: access.get(`knowledge_base:${base.id}`) ?? [] })
      if (method === 'PUT' && tail === '/access') {
        const grants = (request.postDataJSON() as { grants: unknown[] }).grants
        access.set(`knowledge_base:${base.id}`, grants)
        accessCalls.push({ type: 'knowledge_base', id: base.id, grants })
        return json(route, { grants })
      }
    }
    const kbFolder = /^\/knowledge\/folders\/([^/]+)$/.exec(path)
    if (kbFolder) {
      const folder = kbFolders.find((item) => item.id === kbFolder[1])
      if (!folder) return json(route, { error: 'Not found' }, 404)
      if (method === 'PATCH') {
        Object.assign(folder, request.postDataJSON())
        return json(route, { folder })
      }
      if (method === 'DELETE') {
        kbFolders.splice(kbFolders.indexOf(folder), 1)
        return route.fulfill({ status: 204 })
      }
    }
    const kbSource = /^\/knowledge\/sources\/([^/]+)$/.exec(path)
    if (kbSource && method === 'PATCH') {
      const source = kbSources.find((item) => item.id === kbSource[1])
      if (!source) return json(route, { error: 'Not found' }, 404)
      source.folderId = (request.postDataJSON() as { folderId: string | null }).folderId
      kbCalls.push(`move:${source.name}:${source.folderId ?? 'root'}`)
      return json(route, { source })
    }
    if (kbSource && method === 'DELETE') {
      const index = kbSources.findIndex((item) => item.id === kbSource[1])
      if (index >= 0) kbSources.splice(index, 1)
      return route.fulfill({ status: 204 })
    }
    const kbLinksPath = /^\/(agents|projects)\/([^/]+)\/knowledge-bases$/.exec(path)
    if (kbLinksPath) {
      const owner = `${kbLinksPath[1]}:${kbLinksPath[2]}`
      if (method === 'PUT') {
        const ids = (request.postDataJSON() as { baseIds: string[] }).baseIds
        if (kbLinksPath[1] === 'agents' && ids.some((baseId) => kbBases.find((base) => base.id === baseId)?.access === 'view')) return json(route, { error: 'Forbidden' }, 403)
        kbLinks.set(owner, ids)
        kbCalls.push(`link:${owner}:${ids.length}`)
      }
      const bases = (kbLinks.get(owner) ?? []).map((baseId) => kbBases.find((base) => base.id === baseId)).filter((base): base is MockBase => Boolean(base))
      return json(route, { bases: bases.map(baseView), canManage: true, readySources: kbSources.filter((source) => bases.some((base) => base.id === source.baseId)).length })
    }
    if (method === 'GET' && path.startsWith('/favicons/')) {
      return decodeURIComponent(path.slice('/favicons/'.length)) === 'lemonde.fr'
        ? route.fulfill({ status: 200, contentType: 'image/png', body: FAVICON })
        : json(route, { error: 'Not found' }, 404)
    }

    // Comme Fastify : un corps JSON annoncé mais vide est refusé (400). Sans ce
    // contrôle, un DELETE ou un POST sans données passait ici et échouait en vrai.
    const declared = (request.headers()['content-type'] ?? '').startsWith('application/json')
    if (declared && !request.postData()) {
      emptyJsonBodies.push(key)
      return json(route, { error: "Body cannot be empty when content-type is set to 'application/json'" }, 400)
    }

    if (key === 'GET /auth/me') {
      return json(route, { user: { userId: 'u-1', organizationId: ORG, role }, profile: { name: 'Camille Test', email: 'camille@polaris.example' } })
    }
    if (key === 'GET /me/preferences') return json(route, { preferences: { locale: 'fr', sendOnEnter: true, reduceMotion: 'on', memory: false, theme: options.theme ?? 'dark', instructions: '' } })
    // Connexions personnelles (OAuth) : le « fournisseur » renvoie aussitôt sur /mcp/callback.
    if (key === 'GET /me/mcp-connections') {
      const visible = mcpServers.filter((server) => server.auth === 'oauth' && (server.status === 'approved' || (role === 'admin' && server.status === 'pending')))
      return json(route, { connections: visible.map((server) => ({ id: server.id, name: server.name, status: server.status, connected: mcpConnected.has(server.id) })) })
    }
    const connectPath = /^\/mcp-servers\/([^/]+)\/(connect|connection)$/.exec(path)
    if (connectPath && method === 'POST' && connectPath[2] === 'connect') {
      mcpConnecting = connectPath[1]!
      return json(route, { authorizationUrl: `${url.origin}/mcp/callback?state=${'S'.repeat(43)}&code=code-42` })
    }
    if (connectPath && method === 'DELETE' && connectPath[2] === 'connection') {
      mcpConnected.delete(connectPath[1]!)
      return route.fulfill({ status: 204 })
    }
    if (key === 'POST /mcp/oauth/callback') {
      oauthCallbacks.push(request.postDataJSON() as { state: string; code: string })
      mcpConnected.add(mcpConnecting)
      const server = mcpServers.find((item) => item.id === mcpConnecting)
      return json(route, { serverId: mcpConnecting, name: server?.name ?? 'Jira' })
    }
    if (key === 'GET /audio/capabilities') return json(route, { dictation: Boolean(options.voice), speech: Boolean(options.voice) })
    if (key === 'POST /audio/transcriptions') {
      audioCalls.push({ type: String(request.headers()['x-audio-type']), size: request.postDataBuffer()?.length ?? 0 })
      return json(route, { text: 'Combien de jours de congés ?' })
    }
    if (key === 'POST /audio/speech') {
      speechCalls.push((request.postDataJSON() as { text: string }).text)
      return route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(32)]) })
    }
    // Mémoire : deux faits retenus.
    if (key === 'GET /me/memories') return json(route, { memories })
    if (key === 'DELETE /me/memories') {
      memories = []
      return route.fulfill({ status: 204 })
    }
    const memoryPath = /^\/me\/memories\/([^/]+)$/.exec(path)
    if (method === 'DELETE' && memoryPath) {
      memories = memories.filter((item) => item.id !== memoryPath[1])
      return route.fulfill({ status: 204 })
    }
    if (key === 'PUT /me/preferences') {
      const next = request.postDataJSON()
      // Comme l'API : une donnée de santé dans les instructions est refusée.
      if (/diabétique/i.test(next.instructions ?? '')) return json(route, { error: 'Invalid preferences', reason: 'instructions_sensitive' }, 400)
      savedPreferences.push(next)
      return json(route, { preferences: next })
    }
    // Comme l'API : une conversation sans message n'est pas dans l'historique.
    if (key === 'GET /conversations') return json(route, { conversations: conversations.filter((item) => !unwritten.has(item.id)) })
    if (key === 'GET /projects') return json(route, { projects })
    if (key === 'POST /projects') {
      const project = { id: id(), name: (request.postDataJSON() as { name: string }).name, icon: null as string | null, conversationCount: 0, createdAt: now, updatedAt: now }
      projects.unshift(project)
      projectCalls.push(`create:${project.name}`)
      return json(route, { project }, 201)
    }
    const projectIcon = /^\/projects\/([^/]+)\/icon$/.exec(path)
    if (projectIcon && method === 'PUT') {
      const project = projects.find((item) => item.id === projectIcon[1])
      if (!project) return json(route, { error: 'Not found' }, 404)
      project.icon = (request.postDataJSON() as { icon: string | null }).icon
      projectCalls.push(`icon:${project.name}:${project.icon ? 'photo' : 'none'}`)
      return json(route, { project })
    }
    if (key === 'GET /agents') return json(route, { agents: [...(options.agents ?? []), ...installedAgents] })
    // Catalogue d'agents : le vrai (textes de l'API), installé comme un agent ordinaire.
    if (key === 'GET /agent-templates') {
      return json(route, {
        templates: AGENT_TEMPLATES.map((template) => ({
          id: template.id, category: template.category, name: template.name, tagline: template.tagline, capabilities: template.capabilities, limits: template.limits,
          avatar: template.avatar, tools: template.tools, missingTools: [], knowledge: template.knowledge, starters: template.starters, team: [],
          skills: template.skills.map((skill) => ({ name: skill.name, description: skill.description, scripts: 0 })),
          connectors: template.connectors.map((id) => ({ id, name: CONNECTOR_CATALOG.find((item) => item.id === id)?.name ?? id, icon: null, color: null })),
          evaluation: { cases: template.evaluation.cases.length, ...(template.evaluation.measured ? { measured: template.evaluation.measured } : {}) },
        })),
      })
    }
    const templateInstall = /^\/agent-templates\/([a-z0-9-]+)\/install$/.exec(path)
    if (templateInstall && method === 'POST') {
      const template = AGENT_TEMPLATES.find((item) => item.id === templateInstall[1])
      if (!template) return json(route, { error: 'Not found' }, 404)
      templateInstalls.push(template.id)
      const agent = { ...fakeAgent(template.name, { mine: true, tools: template.tools }), id: id(), avatar: template.avatar, instructions: template.instructions }
      installedAgents.push(agent)
      return json(route, { agent: { id: agent.id, name: agent.name }, team: [], missingTools: [] }, 201)
    }
    if (method === 'GET' && /^\/agents\/[^/]+\/knowledge$/.test(path)) {
      return json(route, { knowledge: { id: null, confidential: false, canManage: true, embeddingModel: null, linksEnabled: false, sources: [] } })
    }
    if (key === 'GET /workflows') return json(route, { workflows })
    if (key === 'GET /workflow-templates') return json(route, { templates: workflowTemplates })
    if (key === 'GET /me/workflow-runs') return json(route, { runs: workflowRuns })
    if (method === 'POST' && /^\/workflow-templates\/[^/]+\/install$/.test(path)) {
      const template = workflowTemplates.find((item) => path.includes(item.id))
      if (!template) return json(route, { error: 'Not found' }, 404)
      templateInstalls.push(`workflow:${template.id}`)
      // Comme le serveur : ses agents installés, puis le workflow créé avec eux.
      const steps = template.steps.map((step) => {
        const agent = { ...fakeAgent(step.template === 'redacteur' ? 'Rédacteur' : 'Juriste', { mine: true, tools: ['search_knowledge'] }), id: id() }
        installedAgents.push(agent)
        return { kind: 'agent', agentId: agent.id, instruction: step.instruction }
      })
      const workflow = { id: id(), name: template.name, definition: { steps }, createdAt: now, updatedAt: now }
      workflows.unshift(workflow)
      return json(route, { workflow, trigger: template.trigger }, 201)
    }
    if (key === 'POST /workflows') {
      const body = request.postDataJSON() as { name: string; definition: { steps: unknown[] } }
      workflowSaves.push({ method, body })
      const workflow = { id: id(), ...body, createdAt: now, updatedAt: now }
      workflows.unshift(workflow)
      return json(route, { workflow }, 201)
    }
    const workflowPath = /^\/workflows\/([^/]+)(\/run|\/runs)?$/.exec(path)
    if (workflowPath && method === 'PUT') {
      const body = request.postDataJSON() as { name: string; definition: { steps: unknown[] } }
      workflowSaves.push({ method, body })
      const workflow = workflows.find((item) => item.id === workflowPath[1])
      if (!workflow) return json(route, { error: 'Not found' }, 404)
      Object.assign(workflow, body, { updatedAt: now })
      return json(route, { workflow })
    }
    if (workflowPath && method === 'DELETE') {
      workflows.splice(workflows.findIndex((item) => item.id === workflowPath[1]), 1)
      return route.fulfill({ status: 204 })
    }
    if (workflowPath && method === 'POST' && workflowPath[2] === '/run') {
      const workflow = workflows.find((item) => item.id === workflowPath[1])
      if (!workflow) return json(route, { error: 'Not found' }, 404)
      // Lancé : la première étape attend un accord (on voit l'état sur le schéma).
      const run = { id: id(), workflowId: workflow.id, conversationId: id(), scheduleId: null, step: 0, steps: workflow.definition.steps.length, status: 'waiting', error: null, createdAt: now, updatedAt: now }
      workflowRuns.unshift(run)
      return json(route, { run }, 202)
    }
    if (workflowPath && method === 'GET' && workflowPath[2] === '/runs') return json(route, { runs: workflowRuns.filter((run) => run.workflowId === workflowPath[1]) })
    const stopPath = /^\/workflow-runs\/([^/]+)\/stop$/.exec(path)
    if (stopPath && method === 'POST') {
      const run = workflowRuns.find((item) => item.id === stopPath[1])
      if (!run) return json(route, { error: 'Not found' }, 404)
      run.status = 'stopped'
      return json(route, { run })
    }
    if (key === 'GET /me/schedules') return json(route, { schedules })
    if (key === 'POST /me/schedules') {
      const body = request.postDataJSON() as Record<string, unknown>
      // Comme le serveur : une tâche de workflow n'a pas de conversation propre ; une adresse pour « webhook ».
      const hook = body.kind === 'webhook' ? { url: `http://localhost:5173/api/hooks/${'h'.repeat(43)}` } : undefined
      const schedule = { agentId: null, workflowId: null, ...body, id: id(), conversationId: body.workflowId ? null : id(), rule: body.kind === 'schedule' ? { cadence: body.cadence, hour: body.hour, ...(body.weekday !== undefined ? { weekday: body.weekday } : {}) } : null, enabled: true, nextRunAt: body.kind === 'schedule' ? '2026-10-26T08:00:00.000Z' : null, lastRunAt: null, lastStatus: null }
      schedules.push(schedule)
      return json(route, { schedule, ...(hook ? { hook } : {}) }, 201)
    }
    const schedulePath = /^\/me\/schedules\/([^/]+)(\/run)?$/.exec(path)
    if (schedulePath && method === 'POST' && schedulePath[2]) {
      scheduleRuns.push(schedulePath[1]!)
      // Comme le serveur : l'exécution se termine et laisse sa date et son état.
      const ran = schedules.find((item) => item.id === schedulePath[1])
      if (ran) Object.assign(ran, { lastRunAt: new Date().toISOString(), lastStatus: 'done' })
      return json(route, { ok: true }, 202)
    }
    if (schedulePath && method === 'PATCH') {
      const schedule = schedules.find((item) => item.id === schedulePath[1])!
      Object.assign(schedule, request.postDataJSON() as Record<string, unknown>)
      return json(route, { schedule })
    }
    if (schedulePath && method === 'DELETE') {
      schedules.splice(schedules.findIndex((item) => item.id === schedulePath[1]), 1)
      return route.fulfill({ status: 204 })
    }
    if (path.startsWith('/organization/decision/routing')) {
      const sub = path.slice('/organization/decision/routing'.length)
      decisionCalls.push(`${method} ${sub || '/'}`)
      if (method === 'GET' && sub === '') return json(route, { available: true, labels: { positive: 'complexe', negative: 'simple' }, examples: [...decisionExamples].reverse(), models: [...decisionModels].reverse() })
      if (method === 'POST' && sub === '/examples') {
        const body = request.postDataJSON() as { examples: { text: string; label: string }[] }
        const created = body.examples.map((item) => ({ ...item, id: id(), split: (decisionExamples.length % 3 === 2 ? 'test' : 'train') as 'train' | 'test', createdAt: now }))
        for (const item of created) decisionExamples.push({ ...item, split: decisionExamples.length % 3 === 2 ? 'test' : 'train' })
        return json(route, { examples: created }, 201)
      }
      if (method === 'POST' && sub === '/train') {
        const model = { id: id(), version: decisionModels.length + 1, status: 'candidate', deployable: true, metrics: { candidate: { tp: 12, fn: 0, tn: 12, fp: 0 }, baseline: { tp: 10, fn: 2, tn: 12, fp: 0 }, baselineKind: 'zero_shot', baselineVersion: null, train: 40, test: 24 }, createdAt: now }
        decisionModels.push(model)
        return json(route, { model })
      }
      const activate = /^\/models\/([^/]+)\/activate$/.exec(sub)
      if (method === 'POST' && activate) {
        for (const model of decisionModels) if (model.status === 'active') model.status = 'retired'
        decisionModels.find((model) => model.id === activate[1])!.status = 'active'
        return json(route, { ok: true })
      }
    }
    const qualityPath = /^\/agents\/([^/]+)\/quality(\/.*)?$/.exec(path)
    if (qualityPath) {
      const sub = qualityPath[2] ?? ''
      if (method === 'GET' && sub === '') return json(route, { versions: [...qualityVersions].reverse(), cases: qualityCases })
      if (method === 'POST' && sub === '/cases') {
        const body = request.postDataJSON() as { question: string; rubric: string }
        const created = { id: id(), status: 'active' as const, origin: 'manual' as const, question: body.question, comment: null, rubric: body.rubric, createdAt: now }
        qualityCases.unshift(created)
        return json(route, { case: created }, 201)
      }
      const casePath = /^\/cases\/([^/]+)$/.exec(sub)
      if (method === 'PUT' && casePath) {
        const item = qualityCases.find((entry) => entry.id === casePath[1])!
        Object.assign(item, { status: 'active', rubric: (request.postDataJSON() as { rubric: string }).rubric })
        return json(route, { case: item })
      }
      if (method === 'POST' && sub === '/improve') {
        const total = qualityCases.filter((item) => item.status === 'active').length
        const cases = Object.fromEntries(qualityCases.map((item) => [item.id, { passed: false, reason: 'sec' }]))
        const after = Object.fromEntries(qualityCases.map((item) => [item.id, { passed: true, reason: 'poli' }]))
        qualityVersions[qualityVersions.length - 1]!.score = { passed: 0, total, mean: 1 }
        const body = sse([
          ['progress', { phase: 'before', done: total, total }],
          ['progress', { phase: 'proposal', done: 0, total: 1 }],
          ['result', { kind: 'proposed', judge: 'mistral:mistral-large-latest', before: { score: { passed: 0, total, mean: 1 }, cases }, after: { score: { passed: total, total, mean: 5 }, cases: after }, heldOut: null, proposalId: '11111111-1111-4111-8111-111111111111', instructions: 'Tu es Juriste. Cite toujours la source.' }],
        ])
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body })
      }
      if (method === 'POST' && sub === '/apply') {
        appliedProposals.push((request.postDataJSON() as { proposalId: string }).proposalId)
        const version = { id: id(), version: qualityVersions.length + 1, instructions: 'Tu es Juriste. Cite toujours la source.', source: 'improvement', score: { passed: 2, total: 2, mean: 5 }, createdAt: now }
        qualityVersions.push(version)
        return json(route, { agent: { id: qualityPath[1], instructions: version.instructions }, version })
      }
    }
    // Compétences : bibliothèque, fichiers (texte), versions.
    if (key === 'GET /skills') return json(route, { skills })
    if (key === 'POST /skills') {
      const body = request.postDataJSON() as { name: string; description: string; instructions: string; confidential: boolean }
      const skill = { id: id(), ...body, version: 1, mine: true, canEdit: true, shared: false, files: [] as { id: string; name: string; mediaType: string; size: number; createdAt: string }[], updatedAt: now }
      skills.unshift(skill)
      return json(route, { skill }, 201)
    }
    const skillPath = /^\/skills\/(?!import$)([^/]+)(\/files)?(?:\/([^/]+))?$/.exec(path)
    if (skillPath) {
      const skill = skills.find((item) => item.id === skillPath[1])
      if (!skill) return json(route, { error: 'Not found' }, 404)
      if (method === 'PUT' && !skillPath[2]) {
        Object.assign(skill, request.postDataJSON(), { version: skill.version + 1 })
        return json(route, { skill })
      }
      if (method === 'DELETE' && !skillPath[2]) {
        skills.splice(skills.indexOf(skill), 1)
        return route.fulfill({ status: 204 })
      }
      if (method === 'POST' && skillPath[2]) {
        const name = decodeURIComponent(request.headers()['x-file-name'] ?? 'fichier')
        const file = { id: id(), name, mediaType: 'text/markdown', size: request.postDataBuffer()?.length ?? 0, createdAt: now }
        skill.files.push(file)
        return json(route, { file }, 201)
      }
      if (method === 'DELETE' && skillPath[3]) {
        skill.files = skill.files.filter((file) => file.id !== skillPath[3])
        return route.fulfill({ status: 204 })
      }
    }
    const agentPath = /^\/agents\/([^/]+)$/.exec(path)
    if (method === 'PUT' && agentPath) {
      agentSaves.push(request.postDataJSON() as Record<string, unknown>)
      const input = request.postDataJSON() as Record<string, unknown>
      return json(route, { agent: { ...input, id: agentPath[1], createdBy: 'u-1', canEdit: true } })
    }
    if (method === 'DELETE' && agentPath) return route.fulfill({ status: 204 })
    if (key === 'POST /agents') {
      const input = request.postDataJSON() as Record<string, unknown>
      return json(route, { agent: { ...input, id: id(), createdBy: 'u-1', canEdit: true } }, 201)
    }
    if (key === 'GET /models') {
      // Fournisseurs ouverts par une clé (de l'organisation ou la mienne) : un modèle chacun.
      const opened = keyStatus().providers.filter((item) => item.id !== 'mistral')
      return json(route, {
        providers: [
          { id: 'mistral', available: true, allowed: true, models: [{ id: 'mistral-small-latest', label: 'mistral-small' }, { id: 'mistral-large-latest', label: 'mistral-large' }] },
          ...opened.map((item) => ({ id: item.id, available: item.active !== null, allowed: true, models: item.active ? [{ id: `${item.id}-m1`, label: `${item.id}-m1` }] : [] })),
          {
            id: 'custom',
            available: customProviders.length > 0,
            allowed: true,
            models: customProviders.flatMap((item) => [{ id: `${item.id}/llama-70b`, label: `${item.name} · llama-70b` }]),
          },
        ],
        defaultModel: { provider: 'mistral', model: 'mistral-small-latest' },
      })
    }
    if (key === 'GET /me/model-keys') return json(route, keyStatus())
    if (key === 'POST /organization/model-providers') {
      if (!isAdmin()) return json(route, { error: 'Forbidden' }, 403)
      const body = request.postDataJSON() as { name: string; kind?: 'custom' | 'local'; baseUrl: string; apiKey?: string }
      providerCalls.push(`add:${body.kind ?? 'custom'}:${body.name}`)
      // Serveur local : comme l'API, seulement un hôte de la liste blanche (ici localhost).
      if (body.kind === 'local') {
        const host = /^https?:\/\/([^/:]+)/.exec(body.baseUrl)?.[1]
        if (host !== 'localhost' && host !== '127.0.0.1') return json(route, { error: 'Local server refused', reason: 'host_not_allowed' }, 400)
        customProviders.push({ id: `cp-${customProviders.length + 1}`, name: body.name, kind: 'local', baseUrl: body.baseUrl.replace(/\/+$/, ''), hint: null })
        return json(route, keyStatus())
      }
      // Comme l'API : HTTPS publique, sans paramètres ; « bad » dans la clé : serveur qui refuse.
      if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^?#]*)?$/i.test(body.baseUrl) || /localhost|127\.0\.0\.1/.test(body.baseUrl)) return json(route, { error: 'Invalid URL', reason: 'invalid_endpoint' }, 400)
      if (body.apiKey?.includes('bad')) return json(route, { error: 'Endpoint rejected', reason: 'endpoint_rejected' }, 400)
      customProviders.push({ id: `cp-${customProviders.length + 1}`, name: body.name, baseUrl: body.baseUrl.replace(/\/+$/, ''), hint: body.apiKey ? body.apiKey.slice(-4) : null })
      return json(route, keyStatus())
    }
    const iconPath = /^\/organization\/model-providers\/([^/]+)\/icon$/.exec(path)
    if (iconPath && method === 'PUT') {
      if (!isAdmin()) return json(route, { error: 'Forbidden' }, 403)
      const item = customProviders.find((entry) => entry.id === iconPath[1])
      if (!item) return json(route, { error: 'Not found' }, 404)
      item.icon = (request.postDataJSON() as { icon: string | null }).icon
      providerCalls.push(`icon:${item.id}:${item.icon ? 'set' : 'removed'}`)
      return json(route, keyStatus())
    }
    const namePath = /^\/organization\/model-providers\/([^/]+)\/name$/.exec(path)
    if (namePath && method === 'PUT') {
      if (!isAdmin()) return json(route, { error: 'Forbidden' }, 403)
      const item = customProviders.find((entry) => entry.id === namePath[1])
      if (!item) return json(route, { error: 'Not found' }, 404)
      item.name = (request.postDataJSON() as { name: string }).name.trim()
      providerCalls.push(`name:${item.id}:${item.name}`)
      return json(route, keyStatus())
    }
    const customPath = /^\/organization\/model-providers\/([^/]+)$/.exec(path)
    if (customPath && method === 'DELETE') {
      if (!isAdmin()) return json(route, { error: 'Forbidden' }, 403)
      providerCalls.push(`remove:${customPath[1]}`)
      const index = customProviders.findIndex((item) => item.id === customPath[1])
      if (index < 0) return json(route, { error: 'Not found' }, 404)
      customProviders.splice(index, 1)
      return json(route, keyStatus())
    }
    const keyPath = /^\/(me|organization)\/model-keys\/([a-z]+)$/.exec(path)
    if (keyPath && (method === 'PUT' || method === 'DELETE')) {
      const scope = keyPath[1] === 'me' ? 'personal' : 'organization'
      const provider = keyPath[2]!
      if (scope === 'organization' && role !== 'admin' && role !== 'owner') return json(route, { error: 'Forbidden' }, 403)
      const store = modelKeys[scope]
      if (method === 'DELETE') {
        keyCalls.push(`remove:${scope}:${provider}`)
        if (!store.delete(provider)) return json(route, { error: 'Not found' }, 404)
        return json(route, keyStatus())
      }
      if (scope === 'personal' && !personalKeyProviders.includes(provider)) return json(route, { error: 'Personal keys disabled', reason: 'personal_keys_disabled' }, 403)
      const apiKey = (request.postDataJSON() as { apiKey: string }).apiKey
      keyCalls.push(`set:${scope}:${provider}`)
      if (apiKey.includes('bad')) return json(route, { error: 'Key rejected', reason: 'key_rejected' }, 400)
      store.set(provider, apiKey.slice(-4))
      return json(route, keyStatus())
    }
    // Sécurité : comme l'API (administrateurs ; journal de l'organisation, par pages, filtres).
    if (key.startsWith('GET /admin/audit') || key.startsWith('GET /admin/security') || key === 'PUT /admin/security/retention') {
      if (role !== 'admin' && role !== 'owner') return json(route, { error: 'Forbidden' }, 403)
      if (key === 'GET /admin/security/retention') return json(route, { conversationDays: security.retention, choices: [30, 90, 180, 365, 730, 1095] })
      if (key === 'PUT /admin/security/retention') {
        security.retention = (request.postDataJSON() as { conversationDays: number | null }).conversationDays
        securityCalls.push(`retention:${security.retention ?? 'none'}`)
        return json(route, { conversationDays: security.retention })
      }
      const categories = url.searchParams.get('category')?.split(',') ?? []
      const problems = url.searchParams.get('problems') === '1'
      const shown = security.events.filter((event) => (!categories.length || categories.includes(event.eventType.split('.')[0]!)) && (!problems || event.outcome !== 'success'))
      if (key === 'GET /admin/audit/export') {
        securityCalls.push(`export:${categories.join('+') || 'all'}`)
        return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: ['date,evenement', ...shown.map((event) => event.occurredAt + ',' + event.eventType)].join(String.fromCharCode(13, 10)) })
      }
      const before = url.searchParams.get('before')
      const from = before ? shown.findIndex((event) => event.occurredAt === before) + 1 : 0
      const page = shown.slice(from, from + 50)
      return json(route, { events: page, next: from + 50 < shown.length ? { before: page.at(-1)!.occurredAt, beforeId: page.at(-1)!.id } : null })
    }
    // Identité : comme l'API (administrateurs pour changer ; PNG/JPEG reconnus par leur contenu).
    if (key === 'GET /branding') return json(route, { name: 'Polaris', color: branding.color, logo: branding.logo ? { version: branding.version } : null })
    if (key === 'GET /branding/logo') return branding.logo ? route.fulfill({ status: 200, contentType: branding.logo.type, body: branding.logo.bytes }) : json(route, { error: 'Not found' }, 404)
    if (key === 'PUT /branding/logo' || key === 'DELETE /branding/logo' || key === 'PUT /branding/color') {
      if (role !== 'admin' && role !== 'owner') return json(route, { error: 'Forbidden' }, 403)
      branding.version += 1
      if (key === 'PUT /branding/color') {
        branding.color = (request.postDataJSON() as { color: string | null }).color
        brandingCalls.push(`color:${branding.color ?? 'default'}`)
        return json(route, { color: branding.color })
      }
      if (key === 'DELETE /branding/logo') {
        branding.logo = null
        brandingCalls.push('delete')
        return route.fulfill({ status: 204 })
      }
      const bytes = request.postDataBuffer() ?? Buffer.alloc(0)
      const type = bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : null
      if (!type) return json(route, { error: 'Invalid logo' }, 415)
      branding.logo = { bytes, type }
      brandingCalls.push(`upload:${type}:${bytes.length}`)
      return json(route, { branding: { color: branding.color, logo: { version: branding.version } } })
    }
    if (key === 'GET /admin/overview') {
      // Comme l'API : administrateurs seulement ; des totaux, un agent à partir de 5 personnes.
      if (role !== 'admin' && role !== 'owner') return json(route, { error: 'Forbidden' }, 403)
      const days = Number(url.searchParams.get('days') ?? 30)
      adminOverviewCalls.push(days)
      const start = Date.UTC(2026, 9, 28) - (days - 1) * 86_400_000
      return json(route, {
        days,
        members: { total: 42, active7: 18, active30: 27, activePeriod: days === 7 ? 18 : 27 },
        activity: Array.from({ length: days }, (_, index) => ({ day: new Date(start + index * 86_400_000).toISOString().slice(0, 10), users: index % 7 > 4 ? 0 : 9, messages: index % 7 > 4 ? 0 : 30 + index })),
        agents: [
          { agentId: 'agent-rh', name: 'Assistant RH', messages: 412, users: 19, rating: { up: 38, total: 41 } },
          { agentId: 'agent-prive', name: null, messages: 96, users: 6 },
        ],
        tokens: ['2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01'].map((period, index) => ({ period, byProvider: { mistral: 200_000 * (index + 1) } })),
        monthlyTokenLimit: 2_000_000,
        tools: { web: 42, code: 7 },
        costs: ['2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01'].map((period, index) => ({ period, euros: 12.5 * (index + 1), unpriced: index === 5 ? ['openai:gpt-x'] : [] })),
        monthlyBudget: 100,
      })
    }
    if (key === 'GET /organization/costs') {
      if (role !== 'admin' && role !== 'owner') return json(route, { error: 'Forbidden' }, 403)
      return json(route, {
        period: '2026-10-01',
        models: [
          { provider: 'mistral', model: 'mistral-large-latest', inputTokens: 2_000_000, outputTokens: 1_000_000, euros: 10 },
          { provider: 'openai', model: 'gpt-x', inputTokens: 300_000, outputTokens: 50_000, euros: null },
          { provider: 'local', model: 'qwen3:8b', inputTokens: 900_000, outputTokens: 400_000, euros: 0 },
        ],
        tools: [{ meter: 'image', calls: 12, euros: 0.6 }],
        total: 10.6,
        unpriced: ['openai:gpt-x'],
        budget: 100,
        prices: { models: { 'mistral:mistral-large-latest': { input: 2, output: 6 } }, tools: { image: 0.05 } },
      })
    }
    if (key === 'GET /usage') {
      usageReads.count++
      const mine = options.usage ?? { spent: 3.2, budget: 20 }
      return json(route, {
        usage: { period: '2026-10-01', total: { inputTokens: 1200, outputTokens: 300 }, byProvider: { mistral: { inputTokens: 1200, outputTokens: 300 } }, mine: { inputTokens: 800, outputTokens: 200 }, tools: { web: 42 }, myTools: { web: 4 }, mySpend: mine.spent },
        limits: { monthly: 100_000, memberMonthly: 30_000_000, providers: {}, tools: { web: 500 }, memberTools: { web: 50 }, memberBudget: mine.budget, ...(mine.custom ? { memberBudgetCustom: true } : {}) },
      })
    }
    if (key === 'GET /me/usage' && options.usageFresh) {
      const today = new Date()
      return json(route, {
        period: '2026-11-01',
        trackedSince: null,
        days: Array.from({ length: 30 }, (_, index) => ({ day: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 29 + index)).toISOString().slice(0, 10), inputTokens: 0, outputTokens: 0, euros: 0 })),
        models: [
          { provider: 'mistral', model: 'mistral-small-latest', inputTokens: 290_000, outputTokens: 46_000, euros: null },
          { provider: 'google', model: 'gemini-2.5-flash', inputTokens: 38_200, outputTokens: 6_200, euros: null },
        ],
        agents: [],
        tools: [{ meter: 'code', calls: 13, euros: 0 }, { meter: 'image', calls: 2, euros: 0 }, { meter: 'web', calls: 17, euros: 0 }],
        total: { euros: 0, inputTokens: 328_200, outputTokens: 52_200 },
        budget: null,
      })
    }
    if (key === 'GET /me/usage') {
      const today = new Date()
      const days = Array.from({ length: 30 }, (_, index) => {
        const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 29 + index)).toISOString().slice(0, 10)
        const tokens = index % 6 === 5 ? 0 : 2_000 + index * 150
        return { day, inputTokens: tokens, outputTokens: Math.round(tokens / 8), euros: tokens / 1_000_000 }
      })
      return json(route, {
        period: '2026-11-01',
        trackedSince: days[0]!.day,
        days,
        models: [
          { provider: 'mistral', model: 'mistral-small-latest', inputTokens: 52_000, outputTokens: 6_100, euros: 0.142 },
          { provider: 'openai', model: 'gpt-x', inputTokens: 8_000, outputTokens: 900, euros: null },
        ],
        agents: [
          { id: 'agent-assistantrh', name: 'Assistant RH', avatar: { kind: 'alien', color: 'sky', eyes: 'classic', accessory: 'none' }, inputTokens: 40_000, outputTokens: 4_000, euros: 0.11 },
          { id: null, name: null, avatar: null, inputTokens: 12_000, outputTokens: 2_100, euros: 0.032 },
          { id: 'agent-gone', name: null, avatar: null, inputTokens: 8_000, outputTokens: 900, euros: 0 },
        ],
        tools: [{ meter: 'web', calls: 4, euros: 0.04 }],
        total: { euros: options.usage?.spent ?? 3.2, inputTokens: 60_000, outputTokens: 7_000 },
        budget: options.usage ? options.usage.budget : 20,
      })
    }
    if (key === 'GET /organization') {
      return json(route, {
        organization: { id: ORG, name: 'Polaris', ...(role === 'owner' || role === 'admin' ? { sso: { alias: null, defaultRole: 'member' } } : {}) },
        settings: {
          allowedProviders: ['mistral', 'openai'],
          monthlyTokenLimit: 100_000,
          memberMonthlyTokenLimit: 30_000_000,
          providerTokenLimits: {},
          embeddingProvider: null,
          linksEnabled: false,
          linkDomains: [],
          tools: options.orgTools ?? ['search_knowledge', 'save_to_knowledge'],
          toolLimits: { web: 500 },
          prices: { models: { 'mistral:mistral-large-latest': { input: 2, output: 6 } }, tools: { image: 0.05 } },
          monthlyBudget: 100,
          memberMonthlyBudget: null,
          memberToolLimits: {},
          responseMaxTokens: null,
          responseMaxSeconds: null,
          personalKeyProviders,
        },
        configuredProviders: ['mistral'],
        embeddingProviders: [],
        platformTools: options.platformTools ?? ['search_knowledge', 'save_to_knowledge', 'delegate'],
      })
    }
    if (key === 'PUT /organization/settings') {
      const body = request.postDataJSON() as Record<string, unknown>
      savedSettings.push(body)
      if (Array.isArray(body.personalKeyProviders)) personalKeyProviders = body.personalKeyProviders as string[]
      return json(route, { settings: body })
    }
    if (key === 'GET /organization/members') {
      return json(route, {
        members: [
          { userId: 'u-1', email: 'camille@polaris.example', role, joinedAt: now, monthlyTokens: 1000, monthlyEuros: 0.5, ...(memberBudgets.has('u-1') ? { budget: memberBudgets.get('u-1') } : {}) },
          { userId: 'u-2', email: 'sacha@polaris.example', role: 'member', joinedAt: now, monthlyTokens: 4000, monthlyEuros: 17, unpriced: true, ...(memberBudgets.has('u-2') ? { budget: memberBudgets.get('u-2') } : {}) },
        ],
        invitations: [],
        defaultBudget: 20,
      })
    }
    const budgetPath = /^\/organization\/members\/([^/]+)\/budget$/.exec(path)
    if (budgetPath && (method === 'PUT' || method === 'DELETE')) {
      const budget = method === 'PUT' ? (request.postDataJSON() as { budget: number | null }).budget : undefined
      budgetCalls.push({ userId: budgetPath[1]!, budget: budget === undefined ? 'default' : budget })
      if (budget === undefined) memberBudgets.delete(budgetPath[1]!)
      else memberBudgets.set(budgetPath[1]!, budget)
      return route.fulfill({ status: 204 })
    }
    if (key === 'GET /organization/mcp-servers') return json(route, { servers: mcpServers })
    const serverPath = /^\/organization\/mcp-servers\/([^/]+)(\/discover|\/approve|\/icon|\/name)?$/.exec(path)
    const target = serverPath ? mcpServers.find((item) => item.id === serverPath[1]) : undefined
    if (serverPath && !target) return json(route, { error: 'Not found' }, 404)
    if (serverPath && target && method === 'DELETE' && !serverPath[2]) {
      mcpServers.splice(mcpServers.indexOf(target), 1)
      return route.fulfill({ status: 204 })
    }
    if (serverPath && target && method === 'PUT' && serverPath[2] === '/name') {
      target.name = (request.postDataJSON() as { name: string }).name.trim()
      return json(route, { server: target })
    }
    if (serverPath && target && method === 'PUT' && serverPath[2] === '/icon') {
      target.icon = (request.postDataJSON() as { icon: string | null }).icon
      return json(route, { server: target })
    }
    if (serverPath && target && method === 'PATCH' && !serverPath[2]) {
      const body = request.postDataJSON() as { enabled: boolean }
      target.status = !body.enabled ? 'disabled' : target.tools.length ? 'approved' : 'pending'
      return json(route, { server: target })
    }
    // Comme l'API : un serveur OAuth ne se lit qu'avec le compte de l'administrateur.
    if (serverPath && target && method === 'POST' && serverPath[2] === '/discover') {
      if (target.auth === 'oauth' && !mcpConnected.has(target.id)) return json(route, { error: 'Bad request', reason: 'connect_required' }, 400)
      const tool = (name: string, title: string, readOnlyHint: boolean, description: string, param: string) => ({
        name, title, description, readOnlyHint, supported: true, approved: target.tools.some((item) => item.name === name), fingerprint: `fp-${name}`,
        inputSchema: { properties: { [param]: { type: 'string', description: `${param} demandé` } } },
      })
      return json(route, { tools: [
        tool('search', 'Rechercher', true, 'Cherche dans l’espace de travail.', 'query'),
        tool('fetch', 'Lire une page', true, 'Lit une page par son identifiant.', 'id'),
        tool('create_page', 'Créer une page', false, 'Crée une page.', 'title'),
        // Piège : annoncé en lecture par l'éditeur, alors que son nom dit le contraire.
        tool('delete_page', 'Supprimer une page', true, 'Supprime une page.', 'id'),
      ] })
    }
    if (serverPath && target && method === 'POST' && serverPath[2] === '/approve') {
      const body = request.postDataJSON() as { tools: { name: string; access: string }[] }
      approveCalls.push({ id: target.id, tools: body.tools.map(({ name, access }) => ({ name, access })) })
      target.tools = body.tools.map(({ name, access }) => ({ name, title: null, access }))
      target.status = 'approved'
      return json(route, { server: target })
    }
    // Catalogue : le vrai (données de l'API), pour voir les vrais logos.
    if (key === 'GET /mcp-catalog') return json(route, { connectors: CONNECTOR_CATALOG })
    // Clés d'API : la clé complète n'est renvoyée qu'à la création (comme l'API).
    if (key === 'GET /organization/api-keys') return json(route, { keys: apiKeys })
    if (key === 'POST /organization/api-keys') {
      const body = request.postDataJSON() as { kind?: 'api' | 'scim'; name: string; agentIds?: string[]; expiresInDays: number }
      apiKeyCreates.push(body)
      const kind = body.kind ?? 'api'
      const secret = `${kind === 'scim' ? 'snowfall_scim_' : 'snowfall_sk_'}${'Ab3'.repeat(15)}x`
      const record = { id: id(), name: body.name, prefix: secret.slice(0, kind === 'scim' ? 20 : 18), createdBy: 'u-1', kind, agentIds: body.agentIds ?? [], expiresAt: new Date(Date.now() + body.expiresInDays * 86_400_000).toISOString(), lastUsedAt: null, revokedAt: null, createdAt: now }
      apiKeys.unshift(record)
      return json(route, { key: secret, record }, 201)
    }
    const apiKeyPath = /^\/organization\/api-keys\/([^/]+)$/.exec(path)
    if (apiKeyPath && method === 'DELETE') {
      const found = apiKeys.find((item) => item.id === apiKeyPath[1])
      if (!found) return json(route, { error: 'Not found' }, 404)
      found.revokedAt = now
      return route.fulfill({ status: 204 })
    }
    const catalogAdd = /^\/organization\/mcp-catalog\/([a-z0-9-]+)$/.exec(path)
    if (catalogAdd && method === 'POST') {
      const connector = CONNECTOR_CATALOG.find((item) => item.id === catalogAdd[1])
      if (!connector) return json(route, { error: 'Not found' }, 404)
      const body = request.postDataJSON() as { tenant?: string; token?: string; clientId?: string }
      catalogAdds.push({ id: connector.id, ...body })
      const server: MockServer = { id: id(), name: connector.name, status: 'pending', auth: connector.auth === 'oauth' ? 'oauth' : 'token', kind: 'mcp', url: connector.url, hasToken: Boolean(body.token), catalogId: connector.id, tools: [] }
      mcpServers.push(server)
      return json(route, { server }, 201)
    }
    if (key === 'POST /skills/import') {
      // Comme l'API : script Python gardé, autres langages mis de côté.
      const skill = {
        id: id(), name: 'note-de-synthese', description: 'Rédiger une note de synthèse juridique', instructions: '1. Faits.', confidential: url.searchParams.get('confidential') === 'true', version: 1, mine: true, canEdit: true, shared: false,
        files: [
          { id: id(), name: 'references/plan.md', mediaType: 'text/markdown', size: 12, createdAt: now },
          { id: id(), name: 'scripts/fill.py', mediaType: 'text/x-python', size: 240, createdAt: now },
          { id: id(), name: 'assets/modele.xlsx', mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 8200, createdAt: now, hasOriginal: true },
        ],
        updatedAt: now,
      }
      skills.unshift(skill)
      return json(route, { skill, skipped: [{ name: 'scripts/deploy.sh', reason: 'script' }] }, 201)
    }
    if (key === 'POST /organization/mcp-servers') {
      const body = request.postDataJSON() as { name: string; url: string; openapi?: unknown }
      createdConnectors.push(body)
      const server: MockServer = { id: id(), name: body.name, status: 'pending', kind: body.openapi ? 'openapi' : 'mcp', auth: (body as { oauth?: unknown }).oauth ? 'oauth' : 'token', url: body.url, hasToken: false, tools: [] }
      mcpServers.push(server)
      return json(route, { server }, 201)
    }
    if (key === 'POST /conversations') {
      conversationCreates += 1
      const body = (request.postDataJSON() ?? {}) as { agentId?: string; temporary?: boolean }
      const conversation = { id: id(), title: 'Nouvelle conversation', agentId: body.agentId ?? null, model: null, projectId: null, knowledge: { agent: true, project: true }, createdAt: now, updatedAt: now }
      messages.set(conversation.id, [])
      unwritten.add(conversation.id)
      // Comme le serveur : une temporaire n'apparaît jamais dans l'historique.
      if (body.temporary) {
        temporaryIds.add(conversation.id)
        return json(route, { conversation: { ...conversation, temporary: true } }, 201)
      }
      conversations.unshift(conversation)
      return json(route, { conversation }, 201)
    }
    if (key === 'POST /conversations/import') {
      conversations.unshift({ id: id(), title: 'Voyage importé', agentId: null, model: null, projectId: null, knowledge: { agent: true, project: true }, createdAt: now, updatedAt: now })
      return json(route, { imported: 1, skipped: 0, format: 'chatgpt' }, 201)
    }
    // Composants de maquette : comme l'API (nom unique, l'auteur supprime).
    if (key === 'GET /design-components') return json(route, { components: designComponents })
    if (key === 'POST /design-components') {
      const body = request.postDataJSON() as { name: string; html: string }
      if (designComponents.some((item) => item.name.toLowerCase() === body.name.trim().toLowerCase())) return json(route, { error: 'Name taken' }, 409)
      const component = { id: id(), name: body.name.trim(), html: body.html, mine: true, canDelete: true, createdAt: now }
      designComponents.unshift(component)
      return json(route, { component }, 201)
    }
    if (method === 'DELETE' && path.startsWith('/design-components/')) {
      const index = designComponents.findIndex((item) => item.id === path.slice('/design-components/'.length))
      if (index !== -1) designComponents.splice(index, 1)
      return route.fulfill({ status: 204 })
    }
    // Bibliothèque de prompts (un prompt partagé par une collègue au départ).
    if (key === 'GET /prompts') return json(route, { prompts })
    if (key === 'GET /me/files') return json(route, { files: library })
    if (method === 'DELETE' && path.startsWith('/me/files/')) {
      const index = library.findIndex((item) => item.id === path.slice('/me/files/'.length))
      if (index !== -1) library.splice(index, 1)
      return route.fulfill({ status: 204 })
    }
    if (key === 'GET /me/presets') return json(route, { presets })
    if (key === 'POST /me/presets') {
      const body = request.postDataJSON() as { name: string; settings: Record<string, unknown> }
      const preset = { id: `preset-${++counter}`, name: body.name, settings: body.settings, createdAt: new Date().toISOString() }
      presets.push(preset)
      return json(route, { preset }, 201)
    }
    if (method === 'DELETE' && path.startsWith('/me/presets/')) {
      const index = presets.findIndex((item) => item.id === path.slice('/me/presets/'.length))
      if (index !== -1) presets.splice(index, 1)
      return route.fulfill({ status: 204 })
    }
    if (key === 'POST /prompts') {
      const body = request.postDataJSON() as { name: string; content: string }
      const prompt = { id: id(), ...body, mine: true, shared: false, canEdit: true, updatedAt: now }
      prompts.unshift(prompt)
      return json(route, { prompt }, 201)
    }
    const accessPath = /^\/(agent|prompt)s\/([^/]+)\/access$/.exec(path)
    if (accessPath && method === 'GET') return json(route, { grants: access.get(`${accessPath[1]}:${accessPath[2]}`) ?? [] })
    if (accessPath && method === 'PUT') {
      const { grants } = request.postDataJSON() as { grants: unknown[] }
      access.set(`${accessPath[1]}:${accessPath[2]}`, grants)
      accessCalls.push({ type: accessPath[1]!, id: accessPath[2]!, grants })
      const prompt = prompts.find((item) => item.id === accessPath[2])
      if (prompt) prompt.shared = grants.length > 0
      return json(route, { grants })
    }
    if (key === 'GET /sharing/directory') return json(route, { members: directory, groups: groups.map((group) => ({ id: group.id, name: group.name, memberCount: group.memberIds.length })) })
    if (key === 'GET /groups') return json(route, { groups })
    if (key === 'POST /groups') {
      const group = { id: id(), name: (request.postDataJSON() as { name: string }).name, memberIds: [] as string[] }
      groups.push(group)
      return json(route, { group }, 201)
    }
    const groupPath = /^\/groups\/([^/]+)$/.exec(path)
    if (groupPath && method === 'PUT') {
      const group = groups.find((item) => item.id === groupPath[1])
      if (!group) return json(route, { error: 'Not found' }, 404)
      Object.assign(group, request.postDataJSON())
      return json(route, { group })
    }
    if (groupPath && method === 'DELETE') {
      groups.splice(groups.findIndex((item) => item.id === groupPath[1]), 1)
      return route.fulfill({ status: 204 })
    }
    const promptPath = /^\/prompts\/([^/]+)$/.exec(path)
    if (method === 'DELETE' && promptPath) {
      prompts = prompts.filter((item) => item.id !== promptPath[1])
      return route.fulfill({ status: 204 })
    }
    if (key === 'GET /me/export') return json(route, { format: 'snowfall.personal-data', version: 1, conversations: [] })
    // Partages : un seul lien fictif, ouvert par son jeton.
    if (key === 'POST /shares/open') {
      const { token } = request.postDataJSON() as { token: string }
      const share = sharesById.find((item) => item.token === token)
      if (!share) return json(route, { error: 'Not found' }, 404)
      return json(route, { share: { id: share.id, title: share.title, expiresAt: share.expiresAt, createdAt: now, mine: false, snapshot: { messages: share.messages } } })
    }
    const deleteShare = /^\/shares\/([^/]+)$/.exec(path)
    if (method === 'DELETE' && deleteShare) {
      sharesById = sharesById.filter((item) => item.id !== deleteShare[1])
      return route.fulfill({ status: 204 })
    }
    const conversationPath = /^\/conversations\/([^/]+)(\/.*)?$/.exec(path)
    if (conversationPath) {
      const [, conversationId, rest = ''] = conversationPath
      if (options.branches && method === 'GET' && rest === '/messages') return json(route, { messages: branchShown })
      if (options.branches && method === 'POST' && rest === '/branch') {
        branchShown = branchShown === options.branches.shown ? options.branches.other : options.branches.shown
        return json(route, { messages: branchShown })
      }
      if (method === 'GET' && rest === '/messages') return json(route, { messages: messages.get(conversationId!) ?? [] })
      if ((method === 'GET' && rest === '/context') || (method === 'POST' && rest === '/compact')) {
        if (method === 'POST') {
          compactCalls.push(conversationId!)
          compacted.add(conversationId!)
        }
        const count = (options.branches ? (branchShown ?? []).length : messages.get(conversationId!)?.length) ?? 0
        const base = options.context ?? { tokens: 1_800 }
        const done = compacted.has(conversationId!)
        // Comme le serveur : ce que reçoit le modèle face à sa fenêtre, dernier tour et total.
        const composition = { system: 1_500, tools: 3_200, summary: done ? 300 : 0, messages: done ? 900 : base.tokens }
        const context = {
          tokens: done ? 900 : base.tokens,
          budget: 12_000,
          summaryTokens: composition.summary,
          summarized: done ? Math.max(0, count - 2) : (base.summarized ?? 0),
          messages: count,
          forgotten: done ? 0 : (base.forgotten ?? 0),
          compactable: !done && count >= 4,
          window: 128_000,
          model: 'mistral-small-latest',
          composition,
          used: composition.system + composition.tools + composition.summary + composition.messages,
          lastTurn: { inputTokens: 1_180, outputTokens: 60, euros: 0.00312 },
          total: { inputTokens: 6_400, outputTokens: 420, euros: 0.0164, unpriced: false },
        }
        return json(route, method === 'POST' ? { compacted: true, context } : { context })
      }
      if (method === 'POST' && rest === '/pick') {
        const { content } = (request.postDataJSON() ?? {}) as { content: string }
        pickCalls.push(content)
        return json(route, { choice: options.pick?.(content) ?? null, source: 'model' })
      }
      if (method === 'POST' && rest === '/regenerate') {
        // Comme le serveur : nouvelle version (sœur) de la dernière réponse ; avec un modèle, signée par lui.
        const body = (request.postDataJSON() ?? {}) as { model?: { provider: string; model: string } }
        regenerateCalls.push(body)
        const list = messages.get(conversationId!) ?? []
        const previous = list.pop() as Record<string, unknown> & { id: string; author?: string }
        const next = {
          id: id(),
          role: 'assistant' as const,
          content: options.compareAnswer ?? 'Autre réponse.',
          createdAt: now,
          author: body.model ? `model:${body.model.provider}:${body.model.model}` : previous.author,
          branch: { index: 1, count: 2, siblings: [previous.id, ''] },
        }
        next.branch.siblings[1] = next.id
        versions.set(previous.id, { ...previous, branch: { index: 0, count: 2, siblings: next.branch.siblings } })
        versions.set(next.id, next)
        list.push(next)
        const chunks = next.content.match(/[\s\S]{1,40}/g) ?? []
        const sseBody = [...chunks.map((text) => `event: token\ndata: ${JSON.stringify({ text })}\n\n`), `event: done\ndata: ${JSON.stringify({ assistantMessage: next })}\n\n`].join('')
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sseBody })
      }
      if (method === 'POST' && rest === '/branch') {
        const chosen = versions.get((request.postDataJSON() as { messageId: string }).messageId)
        const list = messages.get(conversationId!) ?? []
        if (!chosen) return json(route, { error: 'Not found' }, 404)
        list[list.length - 1] = chosen as (typeof list)[number]
        branchCalls.push(String(chosen.id))
        return json(route, { messages: list })
      }
      const feedbackPath = /^\/messages\/([^/]+)\/feedback$/.exec(rest)
      if (method === 'PUT' && feedbackPath) {
        const body = request.postDataJSON() as { rating: 'up' | 'down' | null; comment?: string }
        feedbackCalls.push({ messageId: feedbackPath[1]!, ...body })
        return json(route, { feedback: body.rating ? body : null })
      }
      // Aperçu d'un document produit : pages en PNG (comme l'API) ; PDF « bilan » : indisponible.
      const previewPath = /^\/files\/([^/]+)\/preview$/.exec(rest)
      if (method === 'GET' && previewPath) {
        previewCalls.push(previewPath[1]!)
        if (previewPath[1] === 'doc-bilan.pdf') return json(route, { error: 'Unavailable', reason: 'preview_unavailable' }, 503)
        const page = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
        return json(route, { pages: [page, page], total: 3 })
      }
      if (method === 'GET' && rest === '/files') {
        const last = (messages.get(conversationId!) ?? []).filter((item) => item.role === 'assistant').at(-1)
        if (options.officeAnswer && last) {
          const office = (name: string, mediaType: string, size: number) => ({ id: `doc-${name}`, name, mediaType, size, messageId: last.id, createdAt: now })
          return json(route, {
            files: [
              office('bilan.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 38_000),
              // Contrôle de fidélité : deux nombres absents des sources.
              { ...office('audit.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 41_000), review: ['4 h', '25,8 %'] },
              office('ventes.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 9_000),
              office('bilan.pdf', 'application/pdf', 52_000),
            ],
          })
        }
        return json(route, { files: options.imageAnswer && last ? [{ id: 'img-1', name: 'image.png', mediaType: 'image/png', size: FAVICON.length, messageId: last.id, createdAt: now }] : [] })
      }
      if (method === 'GET' && rest === '/files/img-1') return route.fulfill({ status: 200, contentType: 'image/png', body: FAVICON })
      if (method === 'GET' && rest === '/shares') return json(route, { shares: sharesById.map(({ id, token, expiresAt }) => ({ id, token, expiresAt, createdAt: now })) })
      if (method === 'POST' && rest === '/shares') {
        const { days } = request.postDataJSON() as { days: number }
        const conversation = conversations.find((item) => item.id === conversationId)!
        const share = { id: id(), token: 'T'.repeat(43), expiresAt: new Date(Date.parse(now) + days * 86_400_000).toISOString(), title: conversation.title, messages: messages.get(conversationId!) ?? [] }
        sharesById.push(share)
        return json(route, { share: { id: share.id, token: share.token, expiresAt: share.expiresAt, createdAt: now } }, 201)
      }
      if (method === 'GET' && rest === '/run') {
        if (waitingRun?.conversationId !== conversationId) return json(route, { run: null })
        return json(route, {
          run: {
            id: 'r-1',
            kind: 'message',
            question: waitingRun.question,
            status: 'waiting',
            text: "Je l'enregistre. ",
            steps: [{ id: APPROVAL.stepId, name: APPROVAL.tool, status: 'running' }],
            approvals: [APPROVAL],
          },
        })
      }
      if (method === 'POST' && rest === '/run/cancel') {
        cancels += 1
        waitingRun = null
        return route.fulfill({ status: 204 })
      }
      const approvalPath = /^\/approvals\/([^/]+)$/.exec(rest ?? '')
      if (method === 'POST' && approvalPath) {
        const { approved } = request.postDataJSON() as { approved: boolean }
        decisions.push({ approvalId: approvalPath[1]!, approved })
        const question = waitingRun?.question ?? pendingQuestion ?? ''
        waitingRun = null
        const answer = approved ? "Je l'enregistre. C'est noté." : "Je l'enregistre. Je n'enregistre rien."
        const userMessage = { id: id(), role: 'user' as const, content: question, createdAt: now }
        const assistantMessage = { id: id(), role: 'assistant' as const, content: answer, createdAt: now }
        messages.get(conversationId!)?.push(userMessage, assistantMessage)
        return route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            ['step', { id: APPROVAL.stepId, name: APPROVAL.tool, status: approved ? 'done' : 'denied' }],
            ['token', { text: approved ? "C'est noté." : "Je n'enregistre rien." }],
            ['done', { userMessage, assistantMessage }],
          ]),
        })
      }
      if (method === 'DELETE' && rest === '') {
        const index = conversations.findIndex((item) => item.id === conversationId)
        if (index !== -1) conversations.splice(index, 1)
        temporaryIds.delete(conversationId!)
        return route.fulfill({ status: 204 })
      }
      if (method === 'PATCH' && rest === '') {
        // Comme le serveur : agent OU modèle, changeable à tout moment.
        const conversation = conversations.find((item) => item.id === conversationId)
        const body = (request.postDataJSON() ?? {}) as { agentId?: string | null; model?: unknown; settings?: { instructions?: string }; archived?: boolean; tags?: string[] }
        conversationPatches.push(body)
        // Comme le serveur : des instructions avec une donnée de santé sont refusées.
        if (/diabétique/i.test(body.settings?.instructions ?? '')) return json(route, { error: 'Invalid request', reason: 'instructions_sensitive' }, 400)
        if (conversation && ('agentId' in body || 'model' in body)) Object.assign(conversation, { agentId: body.agentId ?? null, model: body.model ?? null })
        if (conversation) {
          const filed = conversation as Record<string, unknown>
          if (body.settings) {
            if (Object.keys(body.settings).length) filed.settings = body.settings
            else delete filed.settings
          }
          if (body.archived !== undefined) {
            if (body.archived) filed.archived = true
            else delete filed.archived
          }
          if (body.tags !== undefined) {
            if (body.tags.length) filed.tags = body.tags
            else delete filed.tags
          }
        }
        return json(route, { conversation })
      }
      if (method === 'POST' && rest === '/messages') {
        unwritten.delete(conversationId!)
        // Réponse en flux (SSE), comme le vrai serveur : jetons, puis « done ».
        const content = String((request.postDataJSON() as { content: string }).content)
        if (options.approval) {
          // Écriture demandée : la réponse s'arrête sur la validation.
          pendingQuestion = content
          return route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: sse([
              ['token', { text: "Je l'enregistre. " }],
              ...(options.approval.team
                ? ([
                    ['step', { id: 'd1', name: 'delegate_task', status: 'running', summary: 'RH' }],
                    ['step', { id: 'd1/k1', name: 'search_knowledge', status: 'done', agent: 'RH', parent: 'd1' }],
                  ] as [string, unknown][])
                : []),
              ['step', { id: APPROVAL.stepId, name: APPROVAL.tool, status: 'running', ...(options.approval.team ? { agent: 'RH', parent: 'd1' } : {}) }],
              ['approval', { ...APPROVAL, ...(options.approval.team ? { onBehalfOf: 'RH' } : {}), ...(options.approval.warning ? { warning: true } : {}), ...(options.approval.exposure ? { exposure: true, title: 'Envoyer une recherche sur le web', detail: 'verification 7731-ZETA' } : {}) }],
              ['paused', {}],
            ]),
          })
        }
        // Comme le serveur : un n° de sécurité sociale bascule la conversation en local, ou la refuse.
        if (options.sensitive && /1 85 05 78 006 084 91/.test(content)) {
          if (options.sensitive === 'blocked') return json(route, { error: 'Local model required', reason: 'sensitive_requires_local', categories: ['nir'] }, 409)
          Object.assign(conversations.find((item) => item.id === conversationId) ?? {}, { sensitive: true })
        }
        if (options.imageAnswer) {
          const userMessage = { id: id(), role: 'user' as const, content, createdAt: now }
          const step = { id: 'i1', name: 'generate_image', status: 'done', summary: 'image', startedAt: 1_000, endedAt: 55_000 }
          const assistantMessage = { id: id(), role: 'assistant' as const, content: 'Voici un alien vert qui vous salue !', createdAt: now, author: 'model:mistral:mistral-small-latest', activity: { startedAt: 500, endedAt: 88_000, steps: [step], consulted: [] } }
          messages.get(conversationId!)?.push(userMessage, assistantMessage)
          return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse([['step', step], ['token', { text: assistantMessage.content }], ['done', { userMessage, assistantMessage }]]) })
        }
        if (options.documentAnswer) {
          const userMessage = { id: id(), role: 'user' as const, content, createdAt: now }
          const step = { id: 'k1', name: 'search_knowledge', status: 'done', summary: 'plafond hôtel Paris', startedAt: 1_000, endedAt: 1_600, found: [1] }
          const answer = 'À Paris, la nuit d’hôtel est plafonnée à 120 € [1].'
          const assistantMessage = { id: id(), role: 'assistant' as const, content: answer, createdAt: now, author: 'model:mistral:mistral-small-latest', sources: [DOC_SOURCE], activity: { startedAt: 900, endedAt: 2_400, steps: [step], consulted: [DOC_SOURCE] } }
          messages.get(conversationId!)?.push(userMessage, assistantMessage)
          return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse([['step', step], ['token', { text: answer }], ['done', { userMessage, assistantMessage }]]) })
        }
        if (options.emptySearch) {
          const userMessage = { id: id(), role: 'user' as const, content, createdAt: now }
          const step = { id: 's1', name: 'web_search', status: 'done', summary: 'OWASP top 10', startedAt: 500, endedAt: 600, empty: true }
          const answer = 'La recherche web n’a renvoyé aucun résultat.'
          const assistantMessage = { id: id(), role: 'assistant' as const, content: answer, createdAt: now, author: 'model:mistral:mistral-small-latest', activity: { startedAt: 400, endedAt: 900, steps: [step], consulted: [] } }
          messages.get(conversationId!)?.push(userMessage, assistantMessage)
          return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse([['step', step], ['token', { text: answer }], ['done', { userMessage, assistantMessage }]]) })
        }
        if (options.research) {
          const userMessage = { id: id(), role: 'user' as const, content, createdAt: now }
          const activity = { startedAt: 500, endedAt: 6_300, steps: RESEARCH_STEPS, consulted: [...RESEARCH_SOURCES, ...RESEARCH_ALSO] }
          const assistantMessage = { id: id(), role: 'assistant' as const, content: RESEARCH_ANSWER, createdAt: now, author: 'model:mistral:mistral-small-latest', sources: RESEARCH_SOURCES, activity }
          messages.get(conversationId!)?.push(userMessage, assistantMessage)
          const conversation = conversations.find((item) => item.id === conversationId)
          if (conversation && conversation.title === 'Nouvelle conversation') conversation.title = content.slice(0, 80)
          return route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: sse([
              ['step', { ...RESEARCH_STEPS[0], status: 'running', endedAt: undefined, found: undefined }],
              ['step', RESEARCH_STEPS[0]],
              ['step', { ...RESEARCH_STEPS[1], status: 'running', endedAt: undefined, found: undefined }],
              ['step', RESEARCH_STEPS[1]],
              ['token', { text: RESEARCH_ANSWER }],
              ['done', { userMessage, assistantMessage }],
            ]),
          })
        }
        const answer = (typeof options.answer === 'function' ? options.answer(content) : options.answer) ?? 'Bonjour !'
        const userMessage = { id: id(), role: 'user' as const, content, createdAt: now }
        // Auteur de la réponse : l'agent ou le modèle de la conversation à cet instant.
        const current = conversations.find((item) => item.id === conversationId) as { agentId: string | null; model: { provider: string; model: string } | null } | undefined
        // Sans choix : le modèle par défaut (celui de GET /models).
        const author = current?.agentId ? `agent:${current.agentId}` : current?.model ? `model:${current.model.provider}:${current.model.model}` : 'model:mistral:mistral-small-latest'
        // Consommation de la réponse (jetons et coût), gardée avec elle comme le fait le serveur.
        const usage = { inputTokens: 1_180, outputTokens: 60, euros: 0.00312, ...(options.answerTools ? { tools: options.answerTools } : {}) }
        const assistantMessage = { id: id(), role: 'assistant' as const, content: answer, createdAt: now, author, activity: { startedAt: 0, endedAt: 0, steps: [], consulted: [], usage }, ...(options.continuation ? { incomplete: true } : {}) }
        messages.get(conversationId!)?.push(userMessage, assistantMessage)
        // Comme le serveur : le premier message donne son titre à la conversation.
        const conversation = conversations.find((item) => item.id === conversationId)
        if (conversation && conversation.title === 'Nouvelle conversation') conversation.title = content.slice(0, 80)
        const chunks = answer.match(/[\s\S]{1,40}/g) ?? []
        const body = [...chunks.map((text) => `event: token\ndata: ${JSON.stringify({ text })}\n\n`), `event: done\ndata: ${JSON.stringify({ userMessage, assistantMessage })}\n\n`].join('')
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body })
      }
      if (method === 'POST' && rest === '/attachments/copy') {
        const source = library.find((item) => item.id === (request.postDataJSON() as { attachmentId: string }).attachmentId)
        if (!source) return json(route, { error: 'Not found' }, 404)
        copies.push(source.id)
        return json(route, { attachment: { ...source, id: id(), messageId: null } }, 201)
      }
      if (method === 'POST' && rest === '/fork') {
        // Comme le serveur : copie de la conversation jusqu'au message choisi (inclus).
        const source = conversations.find((item) => item.id === conversationId)
        const list = messages.get(conversationId!) ?? []
        const end = list.findIndex((item) => item.id === (request.postDataJSON() as { messageId: string }).messageId)
        if (!source || end === -1) return json(route, { error: 'Not found' }, 404)
        const copy = { ...structuredClone(source), id: id(), createdAt: now, updatedAt: now }
        conversations.unshift(copy)
        messages.set(copy.id, list.slice(0, end + 1).map((item) => ({ ...structuredClone(item), id: id() })))
        forks.push({ from: conversationId!, to: copy.id })
        return json(route, { conversation: copy }, 201)
      }
      if (method === 'POST' && rest === '/continue') {
        // Comme le serveur : la suite s'ajoute à la dernière réponse (même message).
        const list = messages.get(conversationId!) ?? []
        const last = list.at(-1) as ({ incomplete?: boolean; content: string } & Record<string, unknown>) | undefined
        if (!last?.incomplete || !options.continuation) return json(route, { error: 'Invalid request' }, 400)
        continueCalls.push(conversationId!)
        last.content += options.continuation
        delete last.incomplete
        const body = [`event: token\ndata: ${JSON.stringify({ text: options.continuation })}\n\n`, `event: done\ndata: ${JSON.stringify({ assistantMessage: last })}\n\n`].join('')
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body })
      }
    }
    unknown.push(key)
    return json(route, { error: 'Not found' }, 404)
  })

  return { usageReads, budgetCalls, compactCalls, pickCalls, projectCalls, kbCalls, unknown, feedbackCalls, decisions, cancels: () => cancels, oauthCallbacks, createdConnectors, audioCalls, speechCalls, savedSettings, appliedProposals, decisionCalls, schedules, scheduleRuns, workflows, workflowSaves, workflowRuns, savedPreferences, conversationPatches, presets, continueCalls, forks, library, copies, regenerateCalls, branchCalls, accessCalls, groups, skills, agentSaves, catalogAdds, mcpServers, emptyJsonBodies, approveCalls, apiKeys, apiKeyCreates, templateInstalls, adminOverviewCalls, brandingCalls, securityCalls, keyCalls, providerCalls, previewCalls, conversationCreates: () => conversationCreates }
}
