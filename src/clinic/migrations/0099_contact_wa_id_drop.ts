/**
 * Migração 99 — `contacts.wa_id` sai (ADR-0024 F4, DEC-335; Paulo, 16/12/2026, «Reconstruir tudo»).
 *
 * Desde a 98 o endereço do contato vive em `contact_addresses` e `wa_id` era só um espelho físico.
 * Estava na restrição `UNIQUE (tenant_id, wa_id)`, e o SQLite não apaga uma coluna que está numa
 * restrição: `contacts` é reconstruída. O Clinic DO aplica sempre `foreign_keys = ON` e não o deixa
 * desligar, por isso o método é o da 16: os descendentes (12 tabelas, por chave estrangeira) vão primeiro para um
 * stash sem restrições, são apagados dos filhos para os pais, `contacts` é copiada sem `wa_id`,
 * trocada, e os descendentes são recriados (pais primeiro) com o DDL e os índices de antes e
 * repovoados a partir do stash.
 *
 * O DDL vem do esquema real da versão 98 (`sqlite_master`), não foi escrito à mão.
 * `0099_contact_wa_id_drop.test.ts` compara o resultado com esse esquema: uma coluna ou índice
 * acrescentado a estas tabelas por outra migração antes da 99 faz o teste falhar em vez de se perder.
 */
export const MIGRATION_ID = 99
export const MIGRATION_NAME = '0099_contact_wa_id_drop'

/** Tabelas reconstruídas, pais primeiro (o teste usa-a para comparar o esquema). */
export const REBUILT_TABLES: readonly string[] = [
  'conversations',
  'messages',
  'attachments',
  'outbound_messages',
  'ai_suggestions',
  'opportunities',
  'opportunity_stage_history',
  'schedule_sessions',
  'active_catalog_subjects',
  'catalog_pending_asks',
  'client_feedback',
  'contact_addresses',
]

export const STATEMENTS: readonly string[] = [
  `PRAGMA defer_foreign_keys = ON`,
  // 1. Os descendentes de contacts saem para tabelas temporárias sem restrições (filhos primeiro).
  `CREATE TABLE contact_addresses__stash99 AS SELECT * FROM contact_addresses`,
  `CREATE TABLE client_feedback__stash99 AS SELECT * FROM client_feedback`,
  `CREATE TABLE catalog_pending_asks__stash99 AS SELECT * FROM catalog_pending_asks`,
  `CREATE TABLE active_catalog_subjects__stash99 AS SELECT * FROM active_catalog_subjects`,
  `CREATE TABLE schedule_sessions__stash99 AS SELECT * FROM schedule_sessions`,
  `CREATE TABLE opportunity_stage_history__stash99 AS SELECT * FROM opportunity_stage_history`,
  `CREATE TABLE opportunities__stash99 AS SELECT * FROM opportunities`,
  `CREATE TABLE ai_suggestions__stash99 AS SELECT * FROM ai_suggestions`,
  `CREATE TABLE outbound_messages__stash99 AS SELECT * FROM outbound_messages`,
  `CREATE TABLE attachments__stash99 AS SELECT * FROM attachments`,
  `CREATE TABLE messages__stash99 AS SELECT * FROM messages`,
  `CREATE TABLE conversations__stash99 AS SELECT * FROM conversations`,
  `DROP TABLE contact_addresses`,
  `DROP TABLE client_feedback`,
  `DROP TABLE catalog_pending_asks`,
  `DROP TABLE active_catalog_subjects`,
  `DROP TABLE schedule_sessions`,
  `DROP TABLE opportunity_stage_history`,
  `DROP TABLE opportunities`,
  `DROP TABLE ai_suggestions`,
  `DROP TABLE outbound_messages`,
  `DROP TABLE attachments`,
  `DROP TABLE messages`,
  `DROP TABLE conversations`,
  // 2. contacts reconstruída sem wa_id.
  `CREATE TABLE contacts__m99 (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    display_name TEXT,
    created_at INTEGER NOT NULL, blocked_at INTEGER, blocked_by_display_name TEXT, blocked_reason TEXT, signal_waived INTEGER NOT NULL DEFAULT 0, signal_waive_reason TEXT, signal_waived_by_clerk_user_id TEXT, signal_waived_by_display_name TEXT, signal_waived_at INTEGER, sex TEXT
    CHECK (sex IS NULL OR sex IN ('feminino', 'masculino')), sex_set_by_clerk_user_id TEXT, sex_set_by_display_name TEXT, sex_set_at INTEGER,
    PRIMARY KEY (tenant_id, id)
  )`,
  `INSERT INTO contacts__m99 (id, tenant_id, display_name, created_at, blocked_at, blocked_by_display_name, blocked_reason, signal_waived, signal_waive_reason, signal_waived_by_clerk_user_id, signal_waived_by_display_name, signal_waived_at, sex, sex_set_by_clerk_user_id, sex_set_by_display_name, sex_set_at)
    SELECT id, tenant_id, display_name, created_at, blocked_at, blocked_by_display_name, blocked_reason, signal_waived, signal_waive_reason, signal_waived_by_clerk_user_id, signal_waived_by_display_name, signal_waived_at, sex, sex_set_by_clerk_user_id, sex_set_by_display_name, sex_set_at FROM contacts`,
  `DROP TABLE contacts`,
  `ALTER TABLE contacts__m99 RENAME TO contacts`,
  // 3. Os descendentes voltam, pais primeiro, com o DDL e os índices que tinham.
  `CREATE TABLE conversations (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('new', 'open', 'closed')),
    assignee_clerk_user_id TEXT,
    assignee_display_name TEXT,
    assignment_version INTEGER NOT NULL DEFAULT 0,
    last_message_at INTEGER,
    last_message_preview TEXT,
    last_message_direction TEXT CHECK (
      last_message_direction IS NULL
      OR last_message_direction IN ('inbound', 'outbound', 'system')
    ),
    unread_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL, ai_reply_paused_at INTEGER, ai_reply_pause_reason TEXT, idle_due_at INTEGER, idle_phase TEXT
      CHECK (
        idle_phase IS NULL
        OR idle_phase IN ('prompt', 'close')
      ), idle_prompt_sent_at INTEGER, media_ask_text_at INTEGER, ai_handoff_timeout_at INTEGER, review_flagged_at INTEGER, review_flagged_source TEXT, review_flag_reason TEXT, review_client_comment TEXT, review_client_comments TEXT, idle_suppressed_at INTEGER, ai_misunderstanding_streak INTEGER NOT NULL DEFAULT 0, closed_reason TEXT, stop_requested_at INTEGER, channel TEXT NOT NULL DEFAULT 'whatsapp',
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
  )`,
  `INSERT INTO conversations (id, tenant_id, contact_id, status, assignee_clerk_user_id, assignee_display_name, assignment_version, last_message_at, last_message_preview, last_message_direction, unread_count, created_at, updated_at, ai_reply_paused_at, ai_reply_pause_reason, idle_due_at, idle_phase, idle_prompt_sent_at, media_ask_text_at, ai_handoff_timeout_at, review_flagged_at, review_flagged_source, review_flag_reason, review_client_comment, review_client_comments, idle_suppressed_at, ai_misunderstanding_streak, closed_reason, stop_requested_at, channel)
    SELECT id, tenant_id, contact_id, status, assignee_clerk_user_id, assignee_display_name, assignment_version, last_message_at, last_message_preview, last_message_direction, unread_count, created_at, updated_at, ai_reply_paused_at, ai_reply_pause_reason, idle_due_at, idle_phase, idle_prompt_sent_at, media_ask_text_at, ai_handoff_timeout_at, review_flagged_at, review_flagged_source, review_flag_reason, review_client_comment, review_client_comments, idle_suppressed_at, ai_misunderstanding_streak, closed_reason, stop_requested_at, channel FROM conversations__stash99`,
  `DROP TABLE conversations__stash99`,
  `CREATE INDEX idx_conversations_list
    ON conversations (tenant_id, last_message_at DESC)`,
  `CREATE INDEX idx_conversations_status
    ON conversations (tenant_id, status)`,
  `CREATE INDEX idx_conversations_contact
    ON conversations (tenant_id, contact_id, updated_at DESC)`,
  `CREATE INDEX idx_conversations_assignee
    ON conversations (tenant_id, assignee_clerk_user_id)`,
  `CREATE INDEX idx_conversations_idle_due
    ON conversations (tenant_id, idle_due_at)
    WHERE idle_due_at IS NOT NULL`,
  `CREATE INDEX idx_conversations_handoff_timeout
    ON conversations (tenant_id, ai_handoff_timeout_at)
    WHERE ai_handoff_timeout_at IS NOT NULL`,
  `CREATE INDEX idx_conversations_review_flagged
    ON conversations (tenant_id, review_flagged_at DESC)
    WHERE review_flagged_at IS NOT NULL`,
  `CREATE TABLE "messages" (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'system')),
    body TEXT NOT NULL,
    external_message_id TEXT,
    delivery_state TEXT NOT NULL CHECK (
      delivery_state IN (
        'received',
        'pending',
        'accepted',
        'delivered',
        'read',
        'failed',
        'unknown'
      )
    ),
    author_clerk_user_id TEXT,
    author_display_name TEXT,
    created_at INTEGER NOT NULL, read_by_clerk_user_id TEXT, read_by_display_name TEXT, read_at INTEGER,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
  )`,
  `INSERT INTO messages (id, tenant_id, conversation_id, direction, body, external_message_id, delivery_state, author_clerk_user_id, author_display_name, created_at, read_by_clerk_user_id, read_by_display_name, read_at)
    SELECT id, tenant_id, conversation_id, direction, body, external_message_id, delivery_state, author_clerk_user_id, author_display_name, created_at, read_by_clerk_user_id, read_by_display_name, read_at FROM messages__stash99`,
  `DROP TABLE messages__stash99`,
  `CREATE UNIQUE INDEX idx_messages_external
    ON messages (tenant_id, external_message_id)
    WHERE external_message_id IS NOT NULL`,
  `CREATE INDEX idx_messages_conv_time
    ON messages (tenant_id, conversation_id, created_at ASC)`,
  `CREATE TABLE attachments (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    message_id TEXT,
    conversation_id TEXT,
    r2_key TEXT NOT NULL,
    content_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL DEFAULT 0,
    filename TEXT,
    sha256 TEXT,
    source TEXT NOT NULL CHECK (
      source IN ('whatsapp_inbound', 'human_upload', 'synthetic')
    ),
    provider_media_id TEXT,
    status TEXT NOT NULL CHECK (
      status IN ('pending', 'ready', 'unavailable', 'failed')
    ),
    failure_code TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    ready_at INTEGER,
    deleted_at INTEGER,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, message_id) REFERENCES messages (tenant_id, id),
    FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
  )`,
  `INSERT INTO attachments (id, tenant_id, message_id, conversation_id, r2_key, content_type, byte_size, filename, sha256, source, provider_media_id, status, failure_code, created_at, updated_at, ready_at, deleted_at)
    SELECT id, tenant_id, message_id, conversation_id, r2_key, content_type, byte_size, filename, sha256, source, provider_media_id, status, failure_code, created_at, updated_at, ready_at, deleted_at FROM attachments__stash99`,
  `DROP TABLE attachments__stash99`,
  `CREATE INDEX idx_attachments_message
    ON attachments (tenant_id, message_id)`,
  `CREATE INDEX idx_attachments_conversation
    ON attachments (tenant_id, conversation_id, created_at DESC)`,
  `CREATE INDEX idx_attachments_status
    ON attachments (tenant_id, status, updated_at)`,
  `CREATE UNIQUE INDEX idx_attachments_provider_media
    ON attachments (tenant_id, provider_media_id)
    WHERE provider_media_id IS NOT NULL AND deleted_at IS NULL`,
  `CREATE UNIQUE INDEX idx_attachments_r2_key
    ON attachments (tenant_id, r2_key)
    WHERE deleted_at IS NULL`,
  `CREATE TABLE "outbound_messages" (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    client_request_id TEXT NOT NULL,
    provider_message_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('text', 'template', 'interactive')),
    template_name TEXT,
    template_language TEXT,
    template_params_json TEXT,
    interactive_json TEXT,
    delivery_state TEXT NOT NULL CHECK (
      delivery_state IN (
        'pending',
        'accepted',
        'delivered',
        'read',
        'failed',
        'unknown'
      )
    ),
    failure_reason TEXT,
    outbox_event_id TEXT,
    ai_suggestion_id TEXT,
    ai_origin_note TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL, meta_error_code INTEGER, pricing_category TEXT, pricing_type TEXT,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id),
    FOREIGN KEY (tenant_id, message_id) REFERENCES messages (tenant_id, id)
  )`,
  `INSERT INTO outbound_messages (id, tenant_id, conversation_id, message_id, client_request_id, provider_message_id, kind, template_name, template_language, template_params_json, interactive_json, delivery_state, failure_reason, outbox_event_id, ai_suggestion_id, ai_origin_note, created_at, updated_at, meta_error_code, pricing_category, pricing_type)
    SELECT id, tenant_id, conversation_id, message_id, client_request_id, provider_message_id, kind, template_name, template_language, template_params_json, interactive_json, delivery_state, failure_reason, outbox_event_id, ai_suggestion_id, ai_origin_note, created_at, updated_at, meta_error_code, pricing_category, pricing_type FROM outbound_messages__stash99`,
  `DROP TABLE outbound_messages__stash99`,
  `CREATE UNIQUE INDEX idx_outbound_client_request
    ON outbound_messages (tenant_id, client_request_id)`,
  `CREATE UNIQUE INDEX idx_outbound_provider
    ON outbound_messages (tenant_id, provider_message_id)
    WHERE provider_message_id IS NOT NULL`,
  `CREATE INDEX idx_outbound_message
    ON outbound_messages (tenant_id, message_id)`,
  `CREATE TABLE ai_suggestions (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('reply', 'summary')),
    status TEXT NOT NULL CHECK (
      status IN (
        'pending', 'used', 'edited', 'discarded', 'failed', 'superseded'
      )
    ),
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    suggested_text TEXT NOT NULL DEFAULT '',
    warning_codes_json TEXT NOT NULL DEFAULT '[]',
    warning_labels_json TEXT NOT NULL DEFAULT '[]',
    source_refs_json TEXT NOT NULL DEFAULT '[]',
    request_meta_json TEXT NOT NULL DEFAULT '{}',
    error_code TEXT,
    requested_by_clerk_user_id TEXT NOT NULL,
    requested_by_display_name TEXT,
    decision TEXT CHECK (
      decision IS NULL OR decision IN ('use', 'edit', 'discard', 'regenerate')
    ),
    decided_by_clerk_user_id TEXT,
    decided_at INTEGER,
    revised_text TEXT,
    outbound_message_id TEXT,
    parent_suggestion_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL, reply_to_message_id TEXT, origin TEXT NOT NULL DEFAULT 'manual', internal_notes TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, conversation_id)
      REFERENCES conversations (tenant_id, id)
  )`,
  `INSERT INTO ai_suggestions (id, tenant_id, conversation_id, kind, status, provider, model, suggested_text, warning_codes_json, warning_labels_json, source_refs_json, request_meta_json, error_code, requested_by_clerk_user_id, requested_by_display_name, decision, decided_by_clerk_user_id, decided_at, revised_text, outbound_message_id, parent_suggestion_id, created_at, updated_at, reply_to_message_id, origin, internal_notes)
    SELECT id, tenant_id, conversation_id, kind, status, provider, model, suggested_text, warning_codes_json, warning_labels_json, source_refs_json, request_meta_json, error_code, requested_by_clerk_user_id, requested_by_display_name, decision, decided_by_clerk_user_id, decided_at, revised_text, outbound_message_id, parent_suggestion_id, created_at, updated_at, reply_to_message_id, origin, internal_notes FROM ai_suggestions__stash99`,
  `DROP TABLE ai_suggestions__stash99`,
  `CREATE INDEX idx_ai_suggestions_conversation
    ON ai_suggestions (tenant_id, conversation_id, created_at DESC)`,
  `CREATE INDEX idx_ai_suggestions_status
    ON ai_suggestions (tenant_id, conversation_id, status, kind)`,
  `CREATE TABLE "opportunities" (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    stage TEXT NOT NULL CHECK (
      stage IN (
        'novo_contato',
        'em_atendimento',
        'horario_proposto',
        'agendado',
        'concluido',
        'perdido'
      )
    ),
    status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
    cycle_number INTEGER NOT NULL DEFAULT 1,
    assignee_clerk_user_id TEXT,
    assignee_display_name TEXT,
    last_interaction_at INTEGER,
    linked_appointment_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id),
    FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
  )`,
  `INSERT INTO opportunities (id, tenant_id, contact_id, conversation_id, stage, status, cycle_number, assignee_clerk_user_id, assignee_display_name, last_interaction_at, linked_appointment_id, created_at, updated_at)
    SELECT id, tenant_id, contact_id, conversation_id, stage, status, cycle_number, assignee_clerk_user_id, assignee_display_name, last_interaction_at, linked_appointment_id, created_at, updated_at FROM opportunities__stash99`,
  `DROP TABLE opportunities__stash99`,
  `CREATE UNIQUE INDEX idx_opportunities_open_conversation
    ON opportunities (tenant_id, conversation_id)
    WHERE status = 'open'`,
  `CREATE INDEX idx_opportunities_stage
    ON opportunities (tenant_id, status, stage, updated_at DESC)`,
  `CREATE INDEX idx_opportunities_contact
    ON opportunities (tenant_id, contact_id, cycle_number DESC)`,
  `CREATE TABLE "opportunity_stage_history" (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    opportunity_id TEXT NOT NULL,
    from_stage TEXT CHECK (
      from_stage IS NULL
      OR from_stage IN (
        'novo_contato',
        'em_atendimento',
        'horario_proposto',
        'agendado',
        'concluido',
        'perdido'
      )
    ),
    to_stage TEXT NOT NULL CHECK (
      to_stage IN (
        'novo_contato',
        'em_atendimento',
        'horario_proposto',
        'agendado',
        'concluido',
        'perdido'
      )
    ),
    actor_clerk_user_id TEXT,
    actor_display_name TEXT,
    note TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, opportunity_id) REFERENCES opportunities (tenant_id, id)
  )`,
  `INSERT INTO opportunity_stage_history (id, tenant_id, opportunity_id, from_stage, to_stage, actor_clerk_user_id, actor_display_name, note, created_at)
    SELECT id, tenant_id, opportunity_id, from_stage, to_stage, actor_clerk_user_id, actor_display_name, note, created_at FROM opportunity_stage_history__stash99`,
  `DROP TABLE opportunity_stage_history__stash99`,
  `CREATE INDEX idx_opportunity_history_time
    ON opportunity_stage_history (tenant_id, opportunity_id, created_at ASC)`,
  `CREATE TABLE "schedule_sessions" (
    tenant_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    service_id TEXT,
    audience_line TEXT CHECK (audience_line IS NULL OR audience_line IN ('feminino', 'masculino')),
    day_label TEXT CHECK (day_label IS NULL OR day_label IN (
      'hoje', 'amanhã', 'depois de amanhã',
      'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'
    )),
    period TEXT CHECK (period IS NULL OR period IN ('manha', 'tarde', 'noite')),
    updated_at INTEGER NOT NULL,
    variant_ids TEXT,
    clock_time TEXT,
    phase TEXT,
    line TEXT,
    professional_pref TEXT,
    date TEXT,
    time TEXT,
    pending_json TEXT,
    last_offer_json TEXT,
    proposal_json TEXT,
    reschedule_appointment_id TEXT,
    catalog_version TEXT,
    provenance_json TEXT, end_help_hint_sent INTEGER NOT NULL DEFAULT 0, human_help_hint_sent INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, conversation_id),
    FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
  )`,
  `INSERT INTO schedule_sessions (tenant_id, conversation_id, service_id, audience_line, day_label, period, updated_at, variant_ids, clock_time, phase, line, professional_pref, date, time, pending_json, last_offer_json, proposal_json, reschedule_appointment_id, catalog_version, provenance_json, end_help_hint_sent, human_help_hint_sent)
    SELECT tenant_id, conversation_id, service_id, audience_line, day_label, period, updated_at, variant_ids, clock_time, phase, line, professional_pref, date, time, pending_json, last_offer_json, proposal_json, reschedule_appointment_id, catalog_version, provenance_json, end_help_hint_sent, human_help_hint_sent FROM schedule_sessions__stash99`,
  `DROP TABLE schedule_sessions__stash99`,
  `CREATE TABLE active_catalog_subjects (
     tenant_id TEXT NOT NULL,
     conversation_id TEXT NOT NULL,
     service_id TEXT NOT NULL,
     variant_ids TEXT,
     audience_line TEXT CHECK (audience_line IS NULL OR audience_line IN ('feminino', 'masculino')),
     source TEXT NOT NULL CHECK (source IN (
       'faq_offer',
       'faq_clarification',
       'price',
       'named_turn',
       'agenda_preselect'
     )),
     catalog_version TEXT NOT NULL DEFAULT '',
     updated_at INTEGER NOT NULL, alternative_service_ids TEXT,
     PRIMARY KEY (tenant_id, conversation_id),
     FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
   )`,
  `INSERT INTO active_catalog_subjects (tenant_id, conversation_id, service_id, variant_ids, audience_line, source, catalog_version, updated_at, alternative_service_ids)
    SELECT tenant_id, conversation_id, service_id, variant_ids, audience_line, source, catalog_version, updated_at, alternative_service_ids FROM active_catalog_subjects__stash99`,
  `DROP TABLE active_catalog_subjects__stash99`,
  `CREATE TABLE catalog_pending_asks (
     tenant_id TEXT NOT NULL,
     conversation_id TEXT NOT NULL,
     ask TEXT NOT NULL CHECK (ask IN ('price', 'duration', 'price_duration')),
     expects TEXT NOT NULL CHECK (expects IN ('service', 'line', 'variant')),
     service_id TEXT,
     question TEXT NOT NULL,
     asked_at INTEGER NOT NULL,
     PRIMARY KEY (tenant_id, conversation_id),
     FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
   )`,
  `INSERT INTO catalog_pending_asks (tenant_id, conversation_id, ask, expects, service_id, question, asked_at)
    SELECT tenant_id, conversation_id, ask, expects, service_id, question, asked_at FROM catalog_pending_asks__stash99`,
  `DROP TABLE catalog_pending_asks__stash99`,
  `CREATE TABLE client_feedback (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    appointment_id TEXT,
    purpose TEXT NOT NULL CHECK (purpose IN ('book', 'reschedule', 'cancel')),
    service_id TEXT,
    service_name TEXT,
    had_signal INTEGER NOT NULL DEFAULT 0,
    page_version TEXT,
    page_version_at INTEGER,
    offered_at INTEGER NOT NULL,
    choice TEXT CHECK (choice IS NULL OR choice IN ('easy', 'medium', 'hard')),
    answered_at INTEGER,
    comment TEXT,
    commented_at INTEGER,
    FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
  )`,
  `INSERT INTO client_feedback (id, tenant_id, contact_id, conversation_id, appointment_id, purpose, service_id, service_name, had_signal, page_version, page_version_at, offered_at, choice, answered_at, comment, commented_at)
    SELECT id, tenant_id, contact_id, conversation_id, appointment_id, purpose, service_id, service_name, had_signal, page_version, page_version_at, offered_at, choice, answered_at, comment, commented_at FROM client_feedback__stash99`,
  `DROP TABLE client_feedback__stash99`,
  `CREATE INDEX idx_client_feedback_contact
    ON client_feedback (tenant_id, contact_id, offered_at)`,
  `CREATE INDEX idx_client_feedback_answered
    ON client_feedback (tenant_id, answered_at)`,
  `CREATE TABLE contact_addresses (
    tenant_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    address TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, channel, address),
    FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
  )`,
  `INSERT INTO contact_addresses (tenant_id, channel, address, contact_id, created_at)
    SELECT tenant_id, channel, address, contact_id, created_at FROM contact_addresses__stash99`,
  `DROP TABLE contact_addresses__stash99`,
  `CREATE INDEX idx_contact_addresses_contact
    ON contact_addresses (tenant_id, contact_id, created_at)`,
]
