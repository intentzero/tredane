export {
  getWhatsappChannel,
  isWhatsappConnected,
  syncWhatsappChannel,
  ensureDisconnectedChannel,
  touchWhatsappLastInbound,
  interruptWhatsappChannel,
  type WhatsappChannelRow,
  type SyncWhatsappChannelInput,
} from './channel'
export {
  readWhatsappMonthUsage,
  WHATSAPP_FREE_SERVICE_MESSAGES,
  META_PAYMENT_ERROR_CODE,
  type WhatsappMonthUsage,
} from './month-usage'
export {
  applyMetaTemplateStatusEvent,
  applyMetaTemplateStatuses,
  whatsappTemplateStatesForAdmin,
  type WhatsappTemplateAdminState,
  type MetaTemplateCreateError,
  isWhatsappTemplateApproved,
  listWhatsappTemplates,
  mapMetaTemplateStatus,
  metaTemplateName,
  resolveWhatsappTemplateVersion,
  reconcileWhatsappTemplateCatalog,
  seedSyntheticWhatsappTemplates,
  upsertWhatsappTemplates,
  validateTemplateSend,
  SYNTHETIC_WHATSAPP_TEMPLATES,
  type MetaTemplateStatusEntry,
  type WhatsappTemplateMode,
  type WhatsappTemplateRow,
} from './templates'
export {
  applyWhatsappIntent,
  renderWhatsappIntent,
  whatsappPreApprovedReady,
  whatsappPreApprovedActionLabels,
  WHATSAPP_CAPABILITIES,
  WHATSAPP_PRE_APPROVED,
  signalTemplatePolicy,
  SIGNAL_TEMPLATE_POLICY_FALLBACK,
  type WhatsappRenderedOutbound,
} from './render'
/*
 * A face que o domínio usa (ADR-0024 F2): nomes do canal, não do provedor. Só o envio
 * (`src/clinic/inbox/operations.ts`) as importa; com um segundo canal, isto passa a escolher
 * o adaptador da conversa (F4).
 */
export {
  applyWhatsappIntent as applyOutboundIntent,
  whatsappPreApprovedReady as channelPreApprovedReady,
  whatsappPreApprovedActionLabels as channelPreApprovedActionLabels,
  WHATSAPP_CAPABILITIES as CHANNEL_CAPABILITIES,
} from './render'
