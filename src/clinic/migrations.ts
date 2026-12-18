import { CLINIC_SCHEMA_VERSION } from './constants'
import { SchemaNotReadyError } from './errors'
import {
  MIGRATION_ID as M1_ID,
  MIGRATION_NAME as M1_NAME,
  STATEMENTS as M1_STATEMENTS,
} from './migrations/0001_clinic_foundation'
import {
  MIGRATION_ID as M2_ID,
  MIGRATION_NAME as M2_NAME,
  STATEMENTS as M2_STATEMENTS,
} from './migrations/0002_realtime_fence'
import {
  MIGRATION_ID as M3_ID,
  MIGRATION_NAME as M3_NAME,
  STATEMENTS as M3_STATEMENTS,
} from './migrations/0003_clinic_config'
import {
  MIGRATION_ID as M4_ID,
  MIGRATION_NAME as M4_NAME,
  STATEMENTS as M4_STATEMENTS,
} from './migrations/0004_inbox'
import {
  MIGRATION_ID as M5_ID,
  MIGRATION_NAME as M5_NAME,
  STATEMENTS as M5_STATEMENTS,
} from './migrations/0005_pipeline'
import {
  MIGRATION_ID as M6_ID,
  MIGRATION_NAME as M6_NAME,
  STATEMENTS as M6_STATEMENTS,
} from './migrations/0006_whatsapp_channel'
import {
  MIGRATION_ID as M7_ID,
  MIGRATION_NAME as M7_NAME,
  STATEMENTS as M7_STATEMENTS,
} from './migrations/0007_outbound_send'
import {
  MIGRATION_ID as M8_ID,
  MIGRATION_NAME as M8_NAME,
  STATEMENTS as M8_STATEMENTS,
} from './migrations/0008_attachments'
import {
  MIGRATION_ID as M9_ID,
  MIGRATION_NAME as M9_NAME,
  STATEMENTS as M9_STATEMENTS,
} from './migrations/0009_appointments_booking'
import {
  MIGRATION_ID as M10_ID,
  MIGRATION_NAME as M10_NAME,
  STATEMENTS as M10_STATEMENTS,
} from './migrations/0010_pix_signal'
import {
  MIGRATION_ID as M11_ID,
  MIGRATION_NAME as M11_NAME,
  STATEMENTS as M11_STATEMENTS,
} from './migrations/0011_scheduling_intent_pix_charge'
import {
  MIGRATION_ID as M12_ID,
  MIGRATION_NAME as M12_NAME,
  STATEMENTS as M12_STATEMENTS,
} from './migrations/0012_pix_payment_confirm'
import {
  MIGRATION_ID as M13_ID,
  MIGRATION_NAME as M13_NAME,
  STATEMENTS as M13_STATEMENTS,
} from './migrations/0013_pix_exceptions'
import {
  MIGRATION_ID as M14_ID,
  MIGRATION_NAME as M14_NAME,
  STATEMENTS as M14_STATEMENTS,
} from './migrations/0014_ai_suggestions'
import {
  MIGRATION_ID as M15_ID,
  MIGRATION_NAME as M15_NAME,
  STATEMENTS as M15_STATEMENTS,
} from './migrations/0015_contact_retention'
import {
  MIGRATION_ID as M16_ID,
  MIGRATION_NAME as M16_NAME,
  STATEMENTS as M16_STATEMENTS,
} from './migrations/0016_schedule_holds'
import {
  MIGRATION_ID as M17_ID,
  MIGRATION_NAME as M17_NAME,
  STATEMENTS as M17_STATEMENTS,
} from './migrations/0017_ai_assist_opt_in'
import {
  MIGRATION_ID as M18_ID,
  MIGRATION_NAME as M18_NAME,
  STATEMENTS as M18_STATEMENTS,
} from './migrations/0018_holds_require_time'
import {
  MIGRATION_ID as M19_ID,
  MIGRATION_NAME as M19_NAME,
  STATEMENTS as M19_STATEMENTS,
} from './migrations/0019_ai_autodraft_read_receipts'
import {
  MIGRATION_ID as M20_ID,
  MIGRATION_NAME as M20_NAME,
  STATEMENTS as M20_STATEMENTS,
} from './migrations/0020_adjustable_duration'
import {
  MIGRATION_ID as M21_ID,
  MIGRATION_NAME as M21_NAME,
  STATEMENTS as M21_STATEMENTS,
} from './migrations/0021_room_capacity'
import type { ClinicDb } from './store'
import {
  MIGRATION_ID as M22_ID,
  MIGRATION_NAME as M22_NAME,
  STATEMENTS as M22_STATEMENTS,
} from './migrations/0022_contact_block'
import {
  MIGRATION_ID as M23_ID,
  MIGRATION_NAME as M23_NAME,
  STATEMENTS as M23_STATEMENTS,
} from './migrations/0023_room_requirement_any'
import {
  MIGRATION_ID as M24_ID,
  MIGRATION_NAME as M24_NAME,
  STATEMENTS as M24_STATEMENTS,
} from './migrations/0024_clinic_hours'
import {
  MIGRATION_ID as M25_ID,
  MIGRATION_NAME as M25_NAME,
  STATEMENTS as M25_STATEMENTS,
} from './migrations/0025_google_business_url'
import {
  MIGRATION_ID as M26_ID,
  MIGRATION_NAME as M26_NAME,
  STATEMENTS as M26_STATEMENTS,
} from './migrations/0026_resource_history_indexes'
import {
  MIGRATION_ID as M27_ID,
  MIGRATION_NAME as M27_NAME,
  STATEMENTS as M27_STATEMENTS,
} from './migrations/0027_service_weekly_windows'
import {
  MIGRATION_ID as M28_ID,
  MIGRATION_NAME as M28_NAME,
  STATEMENTS as M28_STATEMENTS,
} from './migrations/0028_appointment_proposals'
import {
  MIGRATION_ID as M29_ID,
  MIGRATION_NAME as M29_NAME,
  STATEMENTS as M29_STATEMENTS,
} from './migrations/0029_proposal_whatsapp_send'
import {
  MIGRATION_ID as M30_ID,
  MIGRATION_NAME as M30_NAME,
  STATEMENTS as M30_STATEMENTS,
} from './migrations/0030_clinic_abuse_limits'
import {
  MIGRATION_ID as M31_ID,
  MIGRATION_NAME as M31_NAME,
  STATEMENTS as M31_STATEMENTS,
} from './migrations/0031_service_audience'
import {
  MIGRATION_ID as M32_ID,
  MIGRATION_NAME as M32_NAME,
  STATEMENTS as M32_STATEMENTS,
} from './migrations/0032_drop_adjustable_duration'
import {
  MIGRATION_ID as M33_ID,
  MIGRATION_NAME as M33_NAME,
  STATEMENTS as M33_STATEMENTS,
} from './migrations/0033_service_tempo'
import {
  MIGRATION_ID as M34_ID,
  MIGRATION_NAME as M34_NAME,
  STATEMENTS as M34_STATEMENTS,
} from './migrations/0034_service_zones'
import {
  MIGRATION_ID as M35_ID,
  MIGRATION_NAME as M35_NAME,
  STATEMENTS as M35_STATEMENTS,
} from './migrations/0035_variant_kind_audience'
import {
  MIGRATION_ID as M36_ID,
  MIGRATION_NAME as M36_NAME,
  STATEMENTS as M36_STATEMENTS,
} from './migrations/0036_proposal_tempo_state'
import {
  MIGRATION_ID as M37_ID,
  MIGRATION_NAME as M37_NAME,
  STATEMENTS as M37_STATEMENTS,
} from './migrations/0037_professional_home_room'
import {
  MIGRATION_ID as M38_ID,
  MIGRATION_NAME as M38_NAME,
  STATEMENTS as M38_STATEMENTS,
} from './migrations/0038_room_same_sex'
import {
  MIGRATION_ID as M39_ID,
  MIGRATION_NAME as M39_NAME,
  STATEMENTS as M39_STATEMENTS,
} from './migrations/0039_variant_kind_plural'
import {
  MIGRATION_ID as M40_ID,
  MIGRATION_NAME as M40_NAME,
  STATEMENTS as M40_STATEMENTS,
} from './migrations/0040_service_combos'
import {
  MIGRATION_ID as M41_ID,
  MIGRATION_NAME as M41_NAME,
  STATEMENTS as M41_STATEMENTS,
} from './migrations/0041_variant_same_name'
import {
  MIGRATION_ID as M42_ID,
  MIGRATION_NAME as M42_NAME,
  STATEMENTS as M42_STATEMENTS,
} from './migrations/0042_service_room_list'
import {
  MIGRATION_ID as M43_ID,
  MIGRATION_NAME as M43_NAME,
  STATEMENTS as M43_STATEMENTS,
} from './migrations/0043_ai_reply_pause'
import {
  MIGRATION_ID as M44_ID,
  MIGRATION_NAME as M44_NAME,
  STATEMENTS as M44_STATEMENTS,
} from './migrations/0044_schedule_session'
import {
  MIGRATION_ID as M45_ID,
  MIGRATION_NAME as M45_NAME,
  STATEMENTS as M45_STATEMENTS,
} from './migrations/0045_virtual_attendant'
import {
  MIGRATION_ID as M46_ID,
  MIGRATION_NAME as M46_NAME,
  STATEMENTS as M46_STATEMENTS,
} from './migrations/0046_conversation_idle'
import {
  MIGRATION_ID as M47_ID,
  MIGRATION_NAME as M47_NAME,
  STATEMENTS as M47_STATEMENTS,
} from './migrations/0047_proposal_replaces_appointment'
import {
  MIGRATION_ID as M48_ID,
  MIGRATION_NAME as M48_NAME,
  STATEMENTS as M48_STATEMENTS,
} from './migrations/0048_schedule_session_memory'
import {
  MIGRATION_ID as M49_ID,
  MIGRATION_NAME as M49_NAME,
  STATEMENTS as M49_STATEMENTS,
} from './migrations/0049_booking_frame'
import {
  MIGRATION_ID as M50_ID,
  MIGRATION_NAME as M50_NAME,
  STATEMENTS as M50_STATEMENTS,
} from './migrations/0050_service_synonyms'
import {
  MIGRATION_ID as M51_ID,
  MIGRATION_NAME as M51_NAME,
  STATEMENTS as M51_STATEMENTS,
} from './migrations/0051_media_ask_text'
import {
  MIGRATION_ID as M52_ID,
  MIGRATION_NAME as M52_NAME,
  STATEMENTS as M52_STATEMENTS,
} from './migrations/0052_unmatched_terms'
import {
  MIGRATION_ID as M53_ID,
  MIGRATION_NAME as M53_NAME,
  STATEMENTS as M53_STATEMENTS,
} from './migrations/0053_proposal_confirm_suspended'
import {
  MIGRATION_ID as M54_ID,
  MIGRATION_NAME as M54_NAME,
  STATEMENTS as M54_STATEMENTS,
} from './migrations/0054_schedule_session_audience_hold'
import {
  MIGRATION_ID as M55_ID,
  MIGRATION_NAME as M55_NAME,
  STATEMENTS as M55_STATEMENTS,
} from './migrations/0055_variant_selection'
import {
  MIGRATION_ID as M56_ID,
  MIGRATION_NAME as M56_NAME,
  STATEMENTS as M56_STATEMENTS,
} from './migrations/0056_booking_sessions'
import {
  MIGRATION_ID as M57_ID,
  MIGRATION_NAME as M57_NAME,
  STATEMENTS as M57_STATEMENTS,
} from './migrations/0057_end_help_hint'
import {
  MIGRATION_ID as M58_ID,
  MIGRATION_NAME as M58_NAME,
  STATEMENTS as M58_STATEMENTS,
} from './migrations/0058_human_help_hint'
import {
  MIGRATION_ID as M59_ID,
  MIGRATION_NAME as M59_NAME,
  STATEMENTS as M59_STATEMENTS,
} from './migrations/0059_handoff_timeout'
import {
  MIGRATION_ID as M60_ID,
  MIGRATION_NAME as M60_NAME,
  STATEMENTS as M60_STATEMENTS,
} from './migrations/0060_conversation_review_flag'
import {
  MIGRATION_ID as M61_ID,
  MIGRATION_NAME as M61_NAME,
  STATEMENTS as M61_STATEMENTS,
} from './migrations/0061_review_client_comment'
import {
  MIGRATION_ID as M62_ID,
  MIGRATION_NAME as M62_NAME,
  STATEMENTS as M62_STATEMENTS,
} from './migrations/0062_review_client_comments'
import {
  MIGRATION_ID as M63_ID,
  MIGRATION_NAME as M63_NAME,
  STATEMENTS as M63_STATEMENTS,
} from './migrations/0063_booking_lead_minutes'
import {
  MIGRATION_ID as M64_ID,
  MIGRATION_NAME as M64_NAME,
  STATEMENTS as M64_STATEMENTS,
} from './migrations/0064_signal_global_settings'
import {
  MIGRATION_ID as M65_ID,
  MIGRATION_NAME as M65_NAME,
  STATEMENTS as M65_STATEMENTS,
} from './migrations/0065_idle_suppressed'
import {
  MIGRATION_ID as M66_ID,
  MIGRATION_NAME as M66_NAME,
  STATEMENTS as M66_STATEMENTS,
} from './migrations/0066_sinal_timing_lead_credit'
import {
  MIGRATION_ID as M67_ID,
  MIGRATION_NAME as M67_NAME,
  STATEMENTS as M67_STATEMENTS,
} from './migrations/0067_zone_client_explanation'
import {
  MIGRATION_ID as M68_ID,
  MIGRATION_NAME as M68_NAME,
  STATEMENTS as M68_STATEMENTS,
} from './migrations/0068_clinic_knowledge'
import {
  MIGRATION_ID as M69_ID,
  MIGRATION_NAME as M69_NAME,
  STATEMENTS as M69_STATEMENTS,
} from './migrations/0069_llm_jobs'
import {
  MIGRATION_ID as M70_ID,
  MIGRATION_NAME as M70_NAME,
  STATEMENTS as M70_STATEMENTS,
} from './migrations/0070_zone_explanation_audience'
import {
  MIGRATION_ID as M71_ID,
  MIGRATION_NAME as M71_NAME,
  STATEMENTS as M71_STATEMENTS,
} from './migrations/0071_conversation_misunderstanding_streak'
import {
  MIGRATION_ID as M72_ID,
  MIGRATION_NAME as M72_NAME,
  STATEMENTS as M72_STATEMENTS,
} from './migrations/0072_booking_session_quality'
import {
  MIGRATION_ID as M73_ID,
  MIGRATION_NAME as M73_NAME,
  STATEMENTS as M73_STATEMENTS,
} from './migrations/0073_clinic_client_web'
import {
  MIGRATION_ID as M74_ID,
  MIGRATION_NAME as M74_NAME,
  STATEMENTS as M74_STATEMENTS,
} from './migrations/0074_drop_clinic_client_web'
import {
  MIGRATION_ID as M75_ID,
  MIGRATION_NAME as M75_NAME,
  STATEMENTS as M75_STATEMENTS,
} from './migrations/0075_appointment_attendance'
import {
  MIGRATION_ID as M76_ID,
  MIGRATION_NAME as M76_NAME,
  STATEMENTS as M76_STATEMENTS,
} from './migrations/0076_drop_clinic_address'
import {
  MIGRATION_ID as M77_ID,
  MIGRATION_NAME as M77_NAME,
  STATEMENTS as M77_STATEMENTS,
} from './migrations/0077_drop_tempo'
import {
  MIGRATION_ID as M78_ID,
  MIGRATION_NAME as M78_NAME,
  STATEMENTS as M78_STATEMENTS,
} from './migrations/0078_faq_policy_and_ai_booking_limits'
import {
  MIGRATION_ID as M79_ID,
  MIGRATION_NAME as M79_NAME,
  STATEMENTS as M79_STATEMENTS,
} from './migrations/0079_drop_virtual_attendant'
import {
  MIGRATION_ID as M80_ID,
  MIGRATION_NAME as M80_NAME,
  STATEMENTS as M80_STATEMENTS,
} from './migrations/0080_client_web_rr_cursor'
import {
  MIGRATION_ID as M81_ID,
  MIGRATION_NAME as M81_NAME,
  STATEMENTS as M81_STATEMENTS,
} from './migrations/0081_active_catalog_subject'
import {
  MIGRATION_ID as M82_ID,
  MIGRATION_NAME as M82_NAME,
  STATEMENTS as M82_STATEMENTS,
} from './migrations/0082_appointment_presence'
import {
  MIGRATION_ID as M83_ID,
  MIGRATION_NAME as M83_NAME,
  STATEMENTS as M83_STATEMENTS,
} from './migrations/0083_active_catalog_subject_alternatives'
import {
  MIGRATION_ID as M84_ID,
  MIGRATION_NAME as M84_NAME,
  STATEMENTS as M84_STATEMENTS,
} from './migrations/0084_catalog_pending_ask'
import {
  MIGRATION_ID as M85_ID,
  MIGRATION_NAME as M85_NAME,
  STATEMENTS as M85_STATEMENTS,
} from './migrations/0085_unmatched_terms_suggested_service'
import {
  MIGRATION_ID as M86_ID,
  MIGRATION_NAME as M86_NAME,
  STATEMENTS as M86_STATEMENTS,
} from './migrations/0086_agenda_seen'
import {
  MIGRATION_ID as M87_ID,
  MIGRATION_NAME as M87_NAME,
  STATEMENTS as M87_STATEMENTS,
} from './migrations/0087_conversation_closed_reason'
import {
  MIGRATION_ID as M88_ID,
  MIGRATION_NAME as M88_NAME,
  STATEMENTS as M88_STATEMENTS,
} from './migrations/0088_client_feedback'
import {
  MIGRATION_ID as M89_ID,
  MIGRATION_NAME as M89_NAME,
  STATEMENTS as M89_STATEMENTS,
} from './migrations/0089_contact_sex'
import {
  MIGRATION_ID as M90_ID,
  MIGRATION_NAME as M90_NAME,
  STATEMENTS as M90_STATEMENTS,
} from './migrations/0090_appointment_notices'
import {
  MIGRATION_ID as M91_ID,
  MIGRATION_NAME as M91_NAME,
  STATEMENTS as M91_STATEMENTS,
} from './migrations/0091_whatsapp_template_source'
import {
  MIGRATION_ID as M92_ID,
  MIGRATION_NAME as M92_NAME,
  STATEMENTS as M92_STATEMENTS,
} from './migrations/0092_whatsapp_template_meta_reason'
import {
  MIGRATION_ID as M93_ID,
  MIGRATION_NAME as M93_NAME,
  STATEMENTS as M93_STATEMENTS,
} from './migrations/0093_whatsapp_template_versions'
import {
  MIGRATION_ID as M94_ID,
  MIGRATION_NAME as M94_NAME,
  STATEMENTS as M94_STATEMENTS,
} from './migrations/0094_client_web_requests'
import {
  MIGRATION_ID as M95_ID,
  MIGRATION_NAME as M95_NAME,
  STATEMENTS as M95_STATEMENTS,
} from './migrations/0095_daily_occupancy'
import {
  MIGRATION_ID as M96_ID,
  MIGRATION_NAME as M96_NAME,
  STATEMENTS as M96_STATEMENTS,
} from './migrations/0096_appointment_charged'
import {
  MIGRATION_ID as M97_ID,
  MIGRATION_NAME as M97_NAME,
  STATEMENTS as M97_STATEMENTS,
} from './migrations/0097_outbound_meta_status'
import {
  MIGRATION_ID as M98_ID,
  MIGRATION_NAME as M98_NAME,
  STATEMENTS as M98_STATEMENTS,
} from './migrations/0098_contact_addresses'
import {
  MIGRATION_ID as M99_ID,
  MIGRATION_NAME as M99_NAME,
  STATEMENTS as M99_STATEMENTS,
} from './migrations/0099_contact_wa_id_drop'
import {
  MIGRATION_ID as M100_ID,
  MIGRATION_NAME as M100_NAME,
  STATEMENTS as M100_STATEMENTS,
} from './migrations/0100_contact_details'
import {
  MIGRATION_ID as M101_ID,
  MIGRATION_NAME as M101_NAME,
  STATEMENTS as M101_STATEMENTS,
} from './migrations/0101_date_hours'
import type { Clock } from '../db/clock'

export type ClinicMigration = {
  id: number
  name: string
  statements: readonly string[]
}

/** Catálogo ordenado — acrescentar migrações futuras aqui (nunca reescrever aplicadas). */
export const CLINIC_MIGRATIONS: readonly ClinicMigration[] = [
  { id: M1_ID, name: M1_NAME, statements: M1_STATEMENTS },
  { id: M2_ID, name: M2_NAME, statements: M2_STATEMENTS },
  { id: M3_ID, name: M3_NAME, statements: M3_STATEMENTS },
  { id: M4_ID, name: M4_NAME, statements: M4_STATEMENTS },
  { id: M5_ID, name: M5_NAME, statements: M5_STATEMENTS },
  { id: M6_ID, name: M6_NAME, statements: M6_STATEMENTS },
  { id: M7_ID, name: M7_NAME, statements: M7_STATEMENTS },
  { id: M8_ID, name: M8_NAME, statements: M8_STATEMENTS },
  { id: M9_ID, name: M9_NAME, statements: M9_STATEMENTS },
  { id: M10_ID, name: M10_NAME, statements: M10_STATEMENTS },
  { id: M11_ID, name: M11_NAME, statements: M11_STATEMENTS },
  { id: M12_ID, name: M12_NAME, statements: M12_STATEMENTS },
  { id: M13_ID, name: M13_NAME, statements: M13_STATEMENTS },
  { id: M14_ID, name: M14_NAME, statements: M14_STATEMENTS },
  { id: M15_ID, name: M15_NAME, statements: M15_STATEMENTS },
  { id: M16_ID, name: M16_NAME, statements: M16_STATEMENTS },
  { id: M17_ID, name: M17_NAME, statements: M17_STATEMENTS },
  { id: M18_ID, name: M18_NAME, statements: M18_STATEMENTS },
  { id: M19_ID, name: M19_NAME, statements: M19_STATEMENTS },
  { id: M20_ID, name: M20_NAME, statements: M20_STATEMENTS },
  { id: M21_ID, name: M21_NAME, statements: M21_STATEMENTS },
  { id: M22_ID, name: M22_NAME, statements: M22_STATEMENTS },
  { id: M23_ID, name: M23_NAME, statements: M23_STATEMENTS },
  { id: M24_ID, name: M24_NAME, statements: M24_STATEMENTS },
  { id: M25_ID, name: M25_NAME, statements: M25_STATEMENTS },
  { id: M26_ID, name: M26_NAME, statements: M26_STATEMENTS },
  { id: M27_ID, name: M27_NAME, statements: M27_STATEMENTS },
  { id: M28_ID, name: M28_NAME, statements: M28_STATEMENTS },
  { id: M29_ID, name: M29_NAME, statements: M29_STATEMENTS },
  { id: M30_ID, name: M30_NAME, statements: M30_STATEMENTS },
  { id: M31_ID, name: M31_NAME, statements: M31_STATEMENTS },
  { id: M32_ID, name: M32_NAME, statements: M32_STATEMENTS },
  { id: M33_ID, name: M33_NAME, statements: M33_STATEMENTS },
  { id: M34_ID, name: M34_NAME, statements: M34_STATEMENTS },
  { id: M35_ID, name: M35_NAME, statements: M35_STATEMENTS },
  { id: M36_ID, name: M36_NAME, statements: M36_STATEMENTS },
  { id: M37_ID, name: M37_NAME, statements: M37_STATEMENTS },
  { id: M38_ID, name: M38_NAME, statements: M38_STATEMENTS },
  { id: M39_ID, name: M39_NAME, statements: M39_STATEMENTS },
  { id: M40_ID, name: M40_NAME, statements: M40_STATEMENTS },
  { id: M41_ID, name: M41_NAME, statements: M41_STATEMENTS },
  { id: M42_ID, name: M42_NAME, statements: M42_STATEMENTS },
  { id: M43_ID, name: M43_NAME, statements: M43_STATEMENTS },
  { id: M44_ID, name: M44_NAME, statements: M44_STATEMENTS },
  { id: M45_ID, name: M45_NAME, statements: M45_STATEMENTS },
  { id: M46_ID, name: M46_NAME, statements: M46_STATEMENTS },
  { id: M47_ID, name: M47_NAME, statements: M47_STATEMENTS },
  { id: M48_ID, name: M48_NAME, statements: M48_STATEMENTS },
  { id: M49_ID, name: M49_NAME, statements: M49_STATEMENTS },
  { id: M50_ID, name: M50_NAME, statements: M50_STATEMENTS },
  { id: M51_ID, name: M51_NAME, statements: M51_STATEMENTS },
  { id: M52_ID, name: M52_NAME, statements: M52_STATEMENTS },
  { id: M53_ID, name: M53_NAME, statements: M53_STATEMENTS },
  { id: M54_ID, name: M54_NAME, statements: M54_STATEMENTS },
  { id: M55_ID, name: M55_NAME, statements: M55_STATEMENTS },
  { id: M56_ID, name: M56_NAME, statements: M56_STATEMENTS },
  { id: M57_ID, name: M57_NAME, statements: M57_STATEMENTS },
  { id: M58_ID, name: M58_NAME, statements: M58_STATEMENTS },
  { id: M59_ID, name: M59_NAME, statements: M59_STATEMENTS },
  { id: M60_ID, name: M60_NAME, statements: M60_STATEMENTS },
  { id: M61_ID, name: M61_NAME, statements: M61_STATEMENTS },
  { id: M62_ID, name: M62_NAME, statements: M62_STATEMENTS },
  { id: M63_ID, name: M63_NAME, statements: M63_STATEMENTS },
  { id: M64_ID, name: M64_NAME, statements: M64_STATEMENTS },
  { id: M65_ID, name: M65_NAME, statements: M65_STATEMENTS },
  { id: M66_ID, name: M66_NAME, statements: M66_STATEMENTS },
  { id: M67_ID, name: M67_NAME, statements: M67_STATEMENTS },
  { id: M68_ID, name: M68_NAME, statements: M68_STATEMENTS },
  { id: M69_ID, name: M69_NAME, statements: M69_STATEMENTS },
  { id: M70_ID, name: M70_NAME, statements: M70_STATEMENTS },
  { id: M71_ID, name: M71_NAME, statements: M71_STATEMENTS },
  { id: M72_ID, name: M72_NAME, statements: M72_STATEMENTS },
  { id: M73_ID, name: M73_NAME, statements: M73_STATEMENTS },
  { id: M74_ID, name: M74_NAME, statements: M74_STATEMENTS },
  { id: M75_ID, name: M75_NAME, statements: M75_STATEMENTS },
  { id: M76_ID, name: M76_NAME, statements: M76_STATEMENTS },
  { id: M77_ID, name: M77_NAME, statements: M77_STATEMENTS },
  { id: M78_ID, name: M78_NAME, statements: M78_STATEMENTS },
  { id: M79_ID, name: M79_NAME, statements: M79_STATEMENTS },
  { id: M80_ID, name: M80_NAME, statements: M80_STATEMENTS },
  { id: M81_ID, name: M81_NAME, statements: M81_STATEMENTS },
  { id: M82_ID, name: M82_NAME, statements: M82_STATEMENTS },
  { id: M83_ID, name: M83_NAME, statements: M83_STATEMENTS },
  { id: M84_ID, name: M84_NAME, statements: M84_STATEMENTS },
  { id: M85_ID, name: M85_NAME, statements: M85_STATEMENTS },
  { id: M86_ID, name: M86_NAME, statements: M86_STATEMENTS },
  { id: M87_ID, name: M87_NAME, statements: M87_STATEMENTS },
  { id: M88_ID, name: M88_NAME, statements: M88_STATEMENTS },
  { id: M89_ID, name: M89_NAME, statements: M89_STATEMENTS },
  { id: M90_ID, name: M90_NAME, statements: M90_STATEMENTS },
  { id: M91_ID, name: M91_NAME, statements: M91_STATEMENTS },
  { id: M92_ID, name: M92_NAME, statements: M92_STATEMENTS },
  { id: M93_ID, name: M93_NAME, statements: M93_STATEMENTS },
  { id: M94_ID, name: M94_NAME, statements: M94_STATEMENTS },
  { id: M95_ID, name: M95_NAME, statements: M95_STATEMENTS },
  { id: M96_ID, name: M96_NAME, statements: M96_STATEMENTS },
  { id: M97_ID, name: M97_NAME, statements: M97_STATEMENTS },
  { id: M98_ID, name: M98_NAME, statements: M98_STATEMENTS },
  { id: M99_ID, name: M99_NAME, statements: M99_STATEMENTS },
  { id: M100_ID, name: M100_NAME, statements: M100_STATEMENTS },
  { id: M101_ID, name: M101_NAME, statements: M101_STATEMENTS },
]

export type MigrationResult = {
  fromVersion: number
  toVersion: number
  applied: string[]
  status: 'ready' | 'already_ready'
}

function readState(db: ClinicDb): { version: number; status: string } | undefined {
  try {
    return db.get<{ version: number; status: string }>(
      'SELECT version, status FROM clinic_schema_state WHERE id = 1',
    )
  } catch {
    return undefined
  }
}

function ensureBootstrapTables(db: ClinicDb): void {
  // Tabelas de controlo criadas fora das migrações numeradas só se ainda
  // não existirem — permite retomar após falha a meio da migração 1.
  db.exec(`
    CREATE TABLE IF NOT EXISTS clinic_schema_migrations (
      id INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL UNIQUE,
      applied_at INTEGER NOT NULL
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS clinic_schema_state (
      id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
      version INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('ready', 'migrating', 'failed')),
      updated_at INTEGER NOT NULL
    )
  `)
}

/**
 * Runner SQL versionado por instância do DO.
 * Diferente das migrations de classe Wrangler (`new_sqlite_classes`).
 * Falha deixa `status=failed|migrating` e bloqueia operações de negócio.
 * Retentativa é segura: statements usam IF NOT EXISTS / criação idempotente
 * via controlo de versão (só corre migrações com id > version).
 */
export function runClinicMigrations(db: ClinicDb, clock: Clock): MigrationResult {
  ensureBootstrapTables(db)

  const existing = readState(db)
  const fromVersion = existing?.version ?? 0

  if (existing?.status === 'ready' && existing.version === CLINIC_SCHEMA_VERSION) {
    return {
      fromVersion,
      toVersion: existing.version,
      applied: [],
      status: 'already_ready',
    }
  }

  const now = clock.nowMs()
  const pending = CLINIC_MIGRATIONS.filter((m) => m.id > fromVersion)

  if (pending.length === 0 && existing?.status === 'ready') {
    return {
      fromVersion,
      toVersion: existing.version,
      applied: [],
      status: 'already_ready',
    }
  }

  db.run(
    `INSERT INTO clinic_schema_state (id, version, status, updated_at)
     VALUES (1, ?, 'migrating', ?)
     ON CONFLICT(id) DO UPDATE SET status = 'migrating', updated_at = excluded.updated_at`,
    fromVersion,
    now,
  )

  const applied: string[] = []
  let version = fromVersion

  try {
    for (const migration of pending) {
      db.transactionSync(() => {
        for (const statement of migration.statements) {
          db.exec(statement)
        }
        db.run(
          `INSERT OR IGNORE INTO clinic_schema_migrations (id, name, applied_at)
           VALUES (?, ?, ?)`,
          migration.id,
          migration.name,
          clock.nowMs(),
        )
        db.run(
          `UPDATE clinic_schema_state SET version = ?, status = 'ready', updated_at = ? WHERE id = 1`,
          migration.id,
          clock.nowMs(),
        )
      })
      applied.push(migration.name)
      version = migration.id
    }
  } catch (err) {
    try {
      db.run(
        `UPDATE clinic_schema_state SET status = 'failed', updated_at = ? WHERE id = 1`,
        clock.nowMs(),
      )
    } catch {
      /* ignore */
    }
    throw err
  }

  if (version !== CLINIC_SCHEMA_VERSION) {
    db.run(
      `UPDATE clinic_schema_state SET status = 'failed', updated_at = ? WHERE id = 1`,
      clock.nowMs(),
    )
    throw new SchemaNotReadyError(
      `versão ${version} após migrações; esperada ${CLINIC_SCHEMA_VERSION}`,
    )
  }

  return { fromVersion, toVersion: version, applied, status: 'ready' }
}

/**
 * Impede uso com schema parcial ou migração falhada.
 * Operações de negócio devem chamar isto antes de ler/escrever.
 */
export function assertClinicSchemaReady(db: ClinicDb): void {
  const state = readState(db)
  if (!state) {
    throw new SchemaNotReadyError('clinic_schema_state ausente')
  }
  if (state.status !== 'ready') {
    throw new SchemaNotReadyError(`status=${state.status}`)
  }
  if (state.version !== CLINIC_SCHEMA_VERSION) {
    throw new SchemaNotReadyError(
      `esperada ${CLINIC_SCHEMA_VERSION}, encontrada ${state.version}`,
    )
  }
}

/** Simula falha a meio de uma migração (testes): marca failed sem completar. */
export function markClinicSchemaFailed(db: ClinicDb, clock: Clock): void {
  ensureBootstrapTables(db)
  db.run(
    `INSERT INTO clinic_schema_state (id, version, status, updated_at)
     VALUES (1, 0, 'failed', ?)
     ON CONFLICT(id) DO UPDATE SET status = 'failed', updated_at = excluded.updated_at`,
    clock.nowMs(),
  )
}
