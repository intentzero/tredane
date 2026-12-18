import { useAuthSession } from '../../auth/AuthContext'
import { useTenant } from '../../tenant/TenantContext'
import { ErrorState } from '../../states/StatusScreens'
import { useEffect, useState, type ReactNode } from 'react'
import { navigatePanel, type ClinicaFichaPart, type ClinicaSection } from '../../routes'
import { AiProfileCard } from './AiAssistCard'
import { AssistantHub } from './AssistantHub'
import { AutomationLimitsCard } from './AutomationLimitsCard'
import { ClientFeedbackScreen } from './ClientFeedbackScreen'
import { CatalogTransferCard } from './CatalogTransferCard'
import { StagingClearAppointmentsCard } from './StagingClearAppointmentsCard'
import { StagingResetCard } from './StagingResetCard'
import { isStagingHostname } from './whatsapp/WhatsappDevSyncAction'
import { ClinicHub } from './ClinicHub'
import { ClinicReadyScreen } from './ClinicReadyScreen'
import { ClinicContext } from './ClinicContext'
import { ClinicPanel } from './ClinicPanel'
import { ConferirScreen } from './ConferirScreen'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { ResourceForm, ResourcesList } from './ResourcesScreen'
import { ClinicHoursScreen } from './ClinicHoursScreen'
import { ServiceForm, ServicesList } from './ServicesScreen'
import { UnmatchedTermsCard } from './UnmatchedTermsCard'
import { ServiceWords } from './ServiceWords'
import { useClinicConfig } from './useClinicConfig'
import { WhatsappScreen } from './whatsapp/WhatsappScreen'
import { RecebimentoScreen } from './pix/RecebimentoScreen'
import { IdentidadeScreen } from './identity/IdentidadeScreen'
import { KnowledgeScreen } from './KnowledgeScreen'
import { WhatsappDevSyncScreen } from './whatsapp/WhatsappDevSyncScreen'
import { EquipeScreen } from './EquipeScreen'
import { ClinicSubScreen } from './ClinicSubHeader'
import { ClinicHeadingStateProvider, ClinicPageHeader } from './ClinicPageHeader'
import { ClinicSkeleton, type ClinicSkeletonShape } from './ClinicSkeleton'
import { SetupTop } from './SetupTop'

type Props = {
  tenantId: string
  section: ClinicaSection
  entityId?: string
  /** DEC-275(d): parte da ficha do serviço a abrir em foco. */
  part?: ClinicaFichaPart
}

type PageMeta = {
  title: string
  description?: string
  shape: ClinicSkeletonShape
  /** Cabeçalho de página comum (título + frase). Equipe e o início têm o seu. */
  header: boolean
  /** No celular, cabeçalho único de 56 px (DEC-163). */
  mobileSub: boolean
  /** Coluna de 1040 px em vez de 760 px (índice e tabelas). */
  wideColumn?: boolean
}

/** DEC-175: título, frase e forma do esqueleto de cada opção da Clínica. */
export function pageMeta(section: ClinicaSection, entityId?: string): PageMeta {
  switch (section) {
    case 'hub':
      return { title: 'Clínica', shape: 'index', header: false, mobileSub: false, wideColumn: true }
    case 'pronta':
      return { title: 'Clínica pronta', shape: 'cards', header: false, mobileSub: false }
    case 'conferir':
      return {
        title: 'Conferir',
        description: 'Quem faz, onde e o próximo horário de cada serviço. Só leitura; corrija na ficha.',
        shape: 'table',
        header: true,
        mobileSub: true,
        wideColumn: true,
      }
    case 'horarios':
      return {
        title: 'Horário',
        description: 'Quando a clínica atende e os dias de exceção.',
        shape: 'week',
        header: true,
        mobileSub: true,
      }
    case 'recursos':
    case 'profissional':
    case 'sala': {
      const rooms = section === 'sala' || (section === 'recursos' && entityId === 'salas')
      return rooms
        ? {
            title: 'Salas e equipamentos',
            description: 'Onde os serviços acontecem.',
            shape: 'list',
            header: true,
            mobileSub: section === 'recursos',
          }
        : {
            title: 'Profissionais',
            description: 'Quem atende na clínica.',
            shape: 'list',
            header: true,
            mobileSub: section === 'recursos',
          }
    }
    case 'palavras':
      return {
        title: 'O que a IA reconhece',
        description: 'Os nomes do catálogo e as palavras que o cliente pode usar.',
        shape: 'list',
        header: true,
        mobileSub: true,
      }
    case 'servicos':
    case 'servico':
      return {
        title: 'Serviços',
        description: 'O que a clínica oferece, quanto dura e quanto custa.',
        shape: 'table',
        header: true,
        mobileSub: section === 'servicos',
      }
    case 'assistente':
      return {
        title: 'Assistente',
        description: 'Se responde sozinho, o que diz e as proteções.',
        shape: 'cards',
        header: true,
        mobileSub: true,
      }
    case 'assistente-avaliacoes':
      return {
        title: 'Avaliações dos clientes',
        description: 'O que os clientes acharam de marcar, remarcar ou cancelar na agenda online.',
        shape: 'cards',
        header: true,
        mobileSub: true,
      }
    case 'assistente-protecoes':
      return {
        title: 'Proteções',
        description: 'Limites para quem tenta conversar ou marcar em excesso.',
        shape: 'cards',
        header: true,
        mobileSub: true,
      }
    case 'whatsapp':
    case 'whatsapp-trocar':
    case 'whatsapp-historico':
    case 'whatsapp-desconectar':
      return {
        title: 'WhatsApp',
        description: 'O número por onde os clientes falam com a clínica.',
        shape: 'connection',
        header: section === 'whatsapp',
        mobileSub: section === 'whatsapp',
      }
    case 'whatsapp-dev-sync':
      return { title: 'WhatsApp de teste', shape: 'connection', header: false, mobileSub: false }
    case 'recebimento':
      return {
        title: 'Recebimento de sinais',
        description:
          'O Pix do sinal cai na conta da clínica, pela Woovi. O Tredane cria a cobrança e não recebe nem repassa o dinheiro.',
        shape: 'form',
        header: true,
        mobileSub: true,
      }
    case 'identidade':
      return {
        title: 'Identidade da clínica',
        description: 'O logotipo e a cor de destaque que a cliente vê na página de agendar.',
        shape: 'form',
        header: true,
        mobileSub: true,
      }
    case 'conhecimento':
      return {
        title: 'Respostas da clínica',
        description:
          'O que a assistente diz sobre a clínica, com o texto que você aprovou: localização, regras e perguntas frequentes.',
        shape: 'list',
        header: true,
        mobileSub: true,
      }
    case 'equipe':
      return { title: 'Equipe', shape: 'list', header: false, mobileSub: true }
  }
}

/** Título de cada opção da Clínica, o mesmo do cabeçalho; também dá o título do separador. */
export function clinicSectionTitle(section: ClinicaSection, entityId?: string): string {
  return pageMeta(section, entityId).title
}

export function ClinicArea({ tenantId, section, entityId, part }: Props) {
  const { api } = useAuthSession()
  const { generation, active } = useTenant()
  const { snap, error, loading, reload } = useClinicConfig(api, tenantId, generation)
  const wide = useMediaQuery(MEDIA.desktop)
  const clinicName = active.phase === 'ready' ? active.context.name : tenantId
  const isOwner = active.phase === 'ready' && active.context.role === 'owner'
  // null = ainda a perguntar; a Equipe espera por isto para não acrescentar «(você)» depois.
  const [viewer, setViewer] = useState<{ id: string | null } | null>(null)

  useEffect(() => {
    if (!api || section !== 'equipe') return
    let cancelled = false
    setViewer(null)
    void api
      .getMe({ generation, expectGeneration: () => generation })
      .then((me) => {
        if (!cancelled) setViewer({ id: me.clerkUserId })
      })
      .catch(() => {
        if (!cancelled) setViewer({ id: null })
      })
    return () => {
      cancelled = true
    }
  }, [api, section, generation])

  // Respostas da clínica: com o editor aberto, o cabeçalho passa a «Nova/Editar pergunta».
  const [knEditor, setKnEditor] = useState<'new' | 'edit' | null>(null)
  const [knClose, setKnClose] = useState(0)
  const editorTitle =
    section === 'conhecimento' && knEditor
      ? knEditor === 'new'
        ? 'Nova pergunta'
        : 'Editar pergunta'
      : null
  const baseMeta = pageMeta(section, entityId)
  const meta = editorTitle ? { ...baseMeta, title: editorTitle, description: undefined } : baseMeta

  // DEC-372 (3): a lista da tela põe a contagem curta ao lado do título do desktop.
  const [headingState, setHeadingState] = useState<string | null>(null)

  // DEC-175: título e frase comuns; coluna centrada no desktop.
  const page = (node: ReactNode, header = meta.header) => (
    <div className={`clinic-page${meta.wideColumn ? ' clinic-page--wide' : ''}`}>
      {header ? (
        <ClinicPageHeader
          tenantId={tenantId}
          title={meta.title}
          description={meta.description}
          state={headingState}
          back={
            editorTitle
              ? { label: 'Respostas da clínica', onPress: () => setKnClose((n) => n + 1) }
              : section === 'conhecimento' || section.startsWith('assistente-')
              ? {
                  label: 'Assistente',
                  onPress: () =>
                    navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'assistente' }),
                }
              : undefined
          }
        />
      ) : null}
      <ClinicHeadingStateProvider value={setHeadingState}>{node}</ClinicHeadingStateProvider>
    </div>
  )

  // DEC-175: no desktop toda opção abre dentro da moldura (navegação lateral), mesmo a carregar.
  // No celular, cabeçalho único nas telas internas (DEC-163).
  const frame = (node: ReactNode, panel: ReactNode = null) =>
    wide ? (
      <div className="clinic-wide">
        <ClinicContext
          tenantId={tenantId}
          section={section}
          entityId={entityId}
          snap={snap ?? undefined}
        />
        <div className="clinic-work">{node}</div>
        {panel}
      </div>
    ) : meta.mobileSub ? (
      <ClinicSubScreen
        tenantId={tenantId}
        title={meta.title}
        back={
          section === 'palavras'
            ? { section: 'servicos', label: 'Voltar a Serviços', eyebrow: 'Serviços' }
            : editorTitle
              ? {
                  section: 'assistente',
                  label: 'Voltar sem salvar',
                  eyebrow: 'Respostas da clínica',
                  onPress: () => setKnClose((n) => n + 1),
                }
              : section === 'conhecimento' || section.startsWith('assistente-')
              ? { section: 'assistente', label: 'Voltar ao Assistente', eyebrow: 'Assistente' }
              : undefined
        }
      >
        {node}
      </ClinicSubScreen>
    ) : (
      node
    )

  const skeleton = (shape: ClinicSkeletonShape = meta.shape) =>
    frame(page(<ClinicSkeleton shape={shape} label={`Carregando ${meta.title}`} />))

  if (!api) return skeleton()

  if (section === 'equipe') {
    return frame(
      page(
        <EquipeScreen
          tenantId={tenantId}
          api={api}
          generation={generation}
          viewerClerkUserId={viewer?.id ?? null}
          viewerPending={viewer === null}
          supportRequestId={entityId}
        />,
      ),
    )
  }

  if (section === 'whatsapp-dev-sync') {
    return frame(page(<WhatsappDevSyncScreen tenantId={tenantId} api={api} generation={generation} />))
  }

  if (
    section === 'whatsapp' ||
    section === 'whatsapp-trocar' ||
    section === 'whatsapp-historico' ||
    section === 'whatsapp-desconectar'
  ) {
    const mode =
      section === 'whatsapp-trocar'
        ? 'trocar'
        : section === 'whatsapp-desconectar'
          ? 'desconectar'
          : section === 'whatsapp-historico'
            ? 'historico'
            : 'main'
    return frame(
      page(
        <WhatsappScreen
          tenantId={tenantId}
          api={api}
          generation={generation}
          mode={mode}
          clinicName={clinicName}
          isOwner={isOwner}
          agendaReady={snap?.readiness.agendaConfigured ?? false}
          setupTop={snap && isOwner ? <SetupTop tenantId={tenantId} snap={snap} current="whatsapp" /> : null}
        />,
      ),
    )
  }

  if (section === 'recebimento') {
    return frame(page(<RecebimentoScreen tenantId={tenantId} api={api} generation={generation} />))
  }

  if (section === 'identidade') {
    return frame(
      page(
        <IdentidadeScreen
          tenantId={tenantId}
          api={api}
          generation={generation}
          clinicName={clinicName}
          isOwner={isOwner}
        />,
      ),
    )
  }

  const assistantSub =
    section === 'conhecimento' || section === 'assistente-protecoes' || section === 'assistente-avaliacoes'
  if (assistantSub && !isOwner) {
    return frame(
      page(
        <ErrorState
          title="Só a responsável configura o assistente"
          description="Respostas e proteções são configuradas pela responsável."
        />,
      ),
    )
  }

  if (section === 'conferir') {
    return frame(page(<ConferirScreen tenantId={tenantId} api={api} generation={generation} />))
  }

  if (loading && !snap) return skeleton()
  if (error && !snap) {
    return frame(
      page(
        <ErrorState
          title="Não foi possível carregar a clínica"
          description={error}
          actionLabel="Tentar de novo"
          onAction={() => void reload()}
        />,
        false,
      ),
    )
  }
  if (!snap) return skeleton()

  // Desktop: a edição de serviço, profissional ou sala abre por cima da lista (DEC-069).
  let panel: ReactNode = null
  const overList = (title: string, to: ClinicaSection, form: ReactNode, listEntityId?: string) => {
    panel = (
      <ClinicPanel
        key={`${section}:${entityId ?? 'novo'}`}
        title={title}
        onClose={() =>
          navigatePanel({
            kind: 'area',
            area: 'clinica',
            tenantId,
            section: to,
            ...(listEntityId ? { entityId: listEntityId } : {}),
          })
        }
      >
        {form}
      </ClinicPanel>
    )
  }

  // DEC-141 / DEC-042: só a responsável vê e grava as sugestões de sinónimo.
  const termsCard = isOwner ? (
    <UnmatchedTermsCard
      tenantId={tenantId}
      api={api}
      generation={generation}
      services={snap.services}
      onSaved={() => void reload()}
    />
  ) : null

  // Formulários no celular ocupam a tela inteira, com o seu próprio título.
  let bare = false
  const body = (() => {
    switch (section) {
      case 'pronta':
        return (
          <ClinicReadyScreen
            tenantId={tenantId}
            api={api}
            generation={generation}
            snap={snap}
            isOwner={isOwner}
          />
        )
      case 'hub':
        return (
          <ClinicHub
            tenantId={tenantId}
            snap={snap}
            showAssistant={isOwner}
            catalogTransferCard={
              isOwner ? (
                <CatalogTransferCard
                  tenantId={tenantId}
                  api={api}
                  generation={generation}
                  onApplied={() => void reload()}
                />
              ) : null
            }
            stagingCard={
              isOwner && isStagingHostname() && active.phase === 'ready' ? (
                <>
                  <StagingClearAppointmentsCard
                    tenantId={tenantId}
                    api={api}
                    generation={generation}
                    onDone={() => void reload()}
                  />
                  <StagingResetCard
                    tenantId={tenantId}
                    api={api}
                    generation={generation}
                    onDone={() => void reload()}
                  />
                </>
              ) : null
            }
          />
        )
      case 'assistente':
        return (
          <AssistantHub tenantId={tenantId} api={api} generation={generation} snap={snap} isOwner={isOwner} />
        )
      case 'conhecimento':
        return (
          <KnowledgeScreen
            tenantId={tenantId}
            api={api}
            generation={generation}
            onEditorChange={setKnEditor}
            closeEditorSignal={knClose}
            lead={
              <AiProfileCard
                tenantId={tenantId}
                api={api}
                generation={generation}
                initialGoogleBusinessUrl={snap.settings.googleBusinessUrl ?? null}
                initialReschedulePolicy={snap.settings.reschedulePolicy ?? null}
                onSaved={() => void reload()}
              />
            }
          />
        )
      case 'assistente-avaliacoes':
        return <ClientFeedbackScreen tenantId={tenantId} api={api} generation={generation} />
      case 'assistente-protecoes':
        return <AutomationLimitsCard tenantId={tenantId} api={api} generation={generation} />
      case 'servicos':
        return <ServicesList tenantId={tenantId} snap={snap} suggestions={termsCard} />
      case 'palavras':
        return <ServiceWords tenantId={tenantId} snap={snap} suggestions={termsCard} />
      case 'servico': {
        const form = (
          <ServiceForm
            key={entityId ?? 'novo'}
            tenantId={tenantId}
            entityId={entityId ?? 'novo'}
            snap={snap}
            api={api}
            generation={generation}
            onSaved={reload}
            focusPart={part}
          />
        )
        if (!wide) {
          bare = true
          return form
        }
        overList('Serviço', 'servicos', form)
        return <ServicesList tenantId={tenantId} snap={snap} suggestions={termsCard} />
      }
      case 'recursos':
        return (
          <ResourcesList
            key={entityId === 'salas' ? 'room' : 'professional'}
            tenantId={tenantId}
            snap={snap}
            tab={entityId === 'salas' ? 'room' : 'professional'}
          />
        )
      case 'profissional': {
        const form = (
          <ResourceForm
            // Uma ficha por id: de «novo» para a ficha criada, o estado não passa de uma para a outra.
            key={entityId ?? 'novo'}
            tenantId={tenantId}
            kind="professional"
            entityId={entityId ?? 'novo'}
            snap={snap}
            api={api}
            generation={generation}
            onSaved={reload}
          />
        )
        if (!wide) {
          bare = true
          return form
        }
        overList('Profissional', 'recursos', form)
        return <ResourcesList key="professional" tenantId={tenantId} snap={snap} tab="professional" />
      }
      case 'sala': {
        const form = (
          <ResourceForm
            // Uma ficha por id: de «novo» para a ficha criada, o estado não passa de uma para a outra.
            key={entityId ?? 'novo'}
            tenantId={tenantId}
            kind="room"
            entityId={entityId ?? 'novo'}
            snap={snap}
            api={api}
            generation={generation}
            onSaved={reload}
          />
        )
        if (!wide) {
          bare = true
          return form
        }
        overList('Sala', 'recursos', form, 'salas')
        return <ResourcesList key="room" tenantId={tenantId} snap={snap} tab="room" />
      }
      case 'horarios':
        return (
          <ClinicHoursScreen
            tenantId={tenantId}
            snap={snap}
            api={api}
            generation={generation}
            onSaved={reload}
          />
        )
      default:
        return null
    }
  })()

  if (bare) return body
  return frame(page(body), panel)
}
