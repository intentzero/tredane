import { Building2 } from 'lucide-react'
import { useEffect } from 'react'
import { ListBox, ListBoxItem } from 'react-aria-components'
import { SignOutButton } from '../auth/ClerkBridge'
import { isPickingClinic, readLastTenantId } from '../auth/session'
import { homeRoute, navigatePanel } from '../routes'
import { ErrorState } from '../states/StatusScreens'
import { useTenant } from '../tenant/TenantContext'
import { BrandHorizontal, BrandStacked } from '../ui/Brand'
import { AppLoading, AuthAtmosphere } from '../ui/AuthAtmosphere'

function roleLabel(role: 'owner' | 'attendant' | 'professional'): string {
  if (role === 'owner') return 'Responsável'
  if (role === 'professional') return 'Profissional'
  return 'Atendente'
}

/**
 * M-10 — escolher clínica. Uma só → redireciona; várias → lista.
 * Login não concede membership (lista vazia = empty).
 */
export function ClinicSelector() {
  const { listState, selectTenant, active } = useTenant()

  useEffect(() => {
    if (listState.phase === 'unauthenticated') {
      navigatePanel({ kind: 'entrar' }, true)
    }
  }, [listState.phase])

  useEffect(() => {
    if (listState.phase !== 'ready') return
    if (listState.tenants.length !== 1) return
    if (active.phase !== 'none') return
    const only = listState.tenants[0]
    if (!only) return
    void selectTenant(only.tenantId, only.name).then((ok) => {
      if (ok) {
        navigatePanel(homeRoute(only.tenantId, only.role), true)
      }
    })
  }, [listState, active.phase, selectTenant])

  // Reabriu o app com várias clínicas: volta direto à última (se ainda for dela),
  // a menos que tenha tocado em «Trocar clínica».
  const resumeId =
    listState.phase === 'ready' && listState.tenants.length > 1 && !isPickingClinic()
      ? listState.tenants.find((t) => t.tenantId === readLastTenantId())
      : undefined
  const resumeTenantId = resumeId?.tenantId
  const resumeName = resumeId?.name
  useEffect(() => {
    if (!resumeTenantId || active.phase !== 'none') return
    void selectTenant(resumeTenantId, resumeName).then((ok) => {
      if (ok) {
        navigatePanel(homeRoute(resumeTenantId, resumeId?.role ?? 'attendant'), true)
      }
    })
  }, [resumeTenantId, resumeName, active.phase, selectTenant])

  if (resumeTenantId && (active.phase === 'none' || active.phase === 'switching')) {
    return <AppLoading label={`Abrindo ${resumeName ?? 'clínica'}…`} />
  }
  if (listState.phase === 'loading' || listState.phase === 'idle') {
    return <AppLoading label="Carregando clínicas…" />
  }
  if (listState.phase === 'unauthenticated') {
    return <AppLoading label="A redirecionar…" />
  }
  if (listState.phase === 'error') {
    return (
      <ErrorState
        title="Não foi possível listar clínicas"
        description={listState.message}
        actionLabel="Tentar de novo"
        onAction={() => window.location.reload()}
      />
    )
  }
  if (listState.phase === 'empty') {
    return (
      <div className="panel-auth" lang="pt-BR">
        <AuthAtmosphere />
        <div className="panel-auth-stack">
          <div className="panel-auth-hero">
            <div className="panel-auth-brand">
              <BrandHorizontal height={48} />
            </div>
            <div className="panel-auth-copy">
              <h1 className="panel-auth-title">Nenhuma clínica</h1>
              <p>
                O seu login está válido, mas ainda não tem membership numa clínica. Peça um
                convite ao responsável.
              </p>
            </div>
          </div>
          <div className="panel-auth-foot">
            <SignOutButton />
          </div>
        </div>
      </div>
    )
  }

  const tenants = listState.tenants

  if (tenants.length === 1 && (active.phase === 'none' || active.phase === 'switching')) {
    const only = tenants[0]
    return <AppLoading label={`Abrindo ${only?.name ?? 'clínica'}…`} />
  }

  if (active.phase === 'switching') {
    return (
      <AppLoading
        label={`Abrindo ${active.nameHint ?? 'clínica'}…`}
      />
    )
  }

  return (
    <div className="panel-selector" lang="pt-BR">
      <header className="panel-selector-header">
        <BrandStacked width={132} />
        <h1 className="panel-auth-title">Escolha a clínica</h1>
        <p>
          Você tem acesso a mais de uma. Dá para trocar depois, pelo nome da clínica no topo.
        </p>
      </header>

      <ListBox
        aria-label="Clínicas"
        className="panel-clinic-list"
        selectionMode="single"
        onAction={(key) => {
          const tenant = tenants.find((t) => t.tenantId === String(key))
          if (!tenant) return
          void selectTenant(tenant.tenantId, tenant.name).then((ok) => {
            if (ok) {
              navigatePanel(homeRoute(tenant.tenantId, tenant.role), true)
            }
          })
        }}
      >
        {tenants.map((t) => (
          <ListBoxItem
            key={t.tenantId}
            id={t.tenantId}
            className="panel-clinic-item"
            textValue={t.name}
          >
            {t.logoUrl ? (
              // DEC-340: o logotipo da clínica no lugar do ícone, num selo claro nos dois temas.
              <span className="panel-clinic-avatar panel-clinic-avatar--logo" data-theme="light" aria-hidden="true">
                <img src={t.logoUrl} alt="" decoding="async" />
              </span>
            ) : (
              <span className="panel-clinic-avatar" aria-hidden="true">
                <Building2 size={20} strokeWidth={2} />
              </span>
            )}
            <span className="panel-clinic-copy">
              <span className="panel-clinic-name">{t.name}</span>
              <span className="panel-clinic-meta">Sem novidades</span>
            </span>
            <span className="panel-clinic-role">{roleLabel(t.role)}</span>
          </ListBoxItem>
        ))}
      </ListBox>

      <p className="panel-selector-note">
        Ao trocar de clínica, os dados da anterior saem da tela e você só vê as conversas, o
        acompanhamento e a agenda da clínica escolhida.
      </p>

      <div className="panel-auth-foot">
        <SignOutButton />
      </div>
    </div>
  )
}
