// Database adapter
export { default as DatabaseAdapter } from "./adapter";
export type { default as Database } from "./adapter";

// Schema
export { SettingsDB } from "./settings";
export { PluginDB, PLUGIN_SCHEMA, PLUGIN_SCHEMA_VERSION } from "./plugin";
export type { StoredPluginVersion } from "./plugin";
export { GenerationDB } from "./generation";
export { SCHEMA_TABLES, SCHEMA_INDEXES, SCHEMA } from "./schema";

// Initialization
export {
  initDatabase,
  getDatabase,
  closeDatabase,
  isDatabaseEmpty,
  db,
} from "./init";
export type { InitDatabaseHooks } from "./init";
export {
  createDatabaseSafetyPoint,
  createConsistentDatabaseImage,
  getDatabaseSafetyPointRoot,
  listDatabaseSafetyPoints,
  pruneDatabaseSafetyPoints,
} from "./database-safety-point";
export type {
  DatabaseSafetyPoint,
  DatabaseSafetyPointFile,
  DatabaseSafetyPointManifest,
  DatabaseSafetyPointReason,
  DatabaseSafetyPointRetention,
} from "./database-safety-point";
export {
  cleanupOwnedTemporaryDatabase,
  createOwnedTemporaryDatabasePath,
  OWNED_TEMPORARY_DATABASE_MAX_BASENAME_LENGTH,
  OWNED_TEMPORARY_DATABASE_MAX_LABEL_LENGTH,
} from "./owned-temporary-database";
export {
  CURRENT_DATABASE_SCHEMA_VERSION,
  CURRENT_LEGACY_SCHEMA_MIGRATION_NAMES,
  DATABASE_MIGRATION_MANIFEST,
  getCurrentDatabaseSchemaInvariants,
} from "./database-migration-state";
export {
  recordCurrentDatabaseMigration,
  recordCurrentLegacySchemaMigrations,
} from "./database-migration-state";
export type {
  DatabaseLegacyMigrationManifestEntry,
  DatabaseMigrationManifestEntry,
  DatabaseSchemaInvariants,
} from "./database-migration-state";
export {
  acquireDatabaseClientLease,
  inspectDatabaseClientLeases,
  inspectDatabaseClientLock,
  recoverDatabaseClientLock,
} from "./database-client-lock";
export type {
  DatabaseClientLease,
  DatabaseClientLeaseInspection,
  DatabaseClientLeaseOptions,
  DatabaseLockInspection,
  DatabaseLockRecoveryReason,
  DatabaseLockRecoveryResult,
} from "./database-client-lock";
export {
  acquireDatabaseMigrationIntent,
  DatabaseMigrationBusyError,
} from "./database-migration-intent";
export type {
  DatabaseMigrationIntent,
  DatabaseMigrationIntentOptions,
} from "./database-migration-intent";

// DB classes
export { McpDB } from "./mcp";
export { copyMcpDatabaseState, clearMcpDatabaseState } from "./mcp-transfer";
export { MCP_SCHEMA_TABLES } from "./mcp-schema";
export { PromptDB, buildFtsPhraseQuery } from "./prompt";
export {
  repairPromptVersionConsistency,
  type PromptVersionConsistencyRepair,
} from "./prompt-version-consistency";
export { PromptRelationDB } from "./prompt-relation";
export { PromptOutputFormatDB } from "./prompt-output-format";
export { PromptVocabDB } from "./prompt-vocab";
export {
  PROMPT_VOCAB_SCHEMA,
  migratePromptVocabSchema,
} from "./prompt-vocab-schema";
export {
  PromptFeedbackDB,
  PROMPT_FEEDBACK_SCHEMA,
  migratePromptFeedback,
} from "./prompt-feedback";
export {
  PromptOrchestrationRunDB,
  migratePromptOrchestrationRuns,
  type PromptOrchestrationRunInput,
} from "./prompt-orchestration-runs";
export {
  PromptOrchestratorStateDB,
  PROMPT_ORCHESTRATOR_STATE_SCHEMA,
  migratePromptOrchestratorState,
} from "./prompt-orchestrator-state";
export {
  PromptScriptFlowDB,
  PROMPT_SCRIPT_FLOW_SCHEMA,
  migratePromptScriptFlow,
  type StoredScriptFlow,
} from "./prompt-script-flow";
export { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";
export {
  PromptKnowledgeDB,
  PROMPT_KNOWLEDGE_SCHEMA,
  migratePromptKnowledge,
} from "./prompt-knowledge";
export {
  PromptReferenceDB,
  PROMPT_REFERENCE_SCHEMA,
  migratePromptReference,
} from "./prompt-reference";
export {
  PromptCorpusDB,
  PROMPT_CORPUS_SCHEMA,
  migratePromptCorpus,
} from "./prompt-corpus";
export type { PromptCorpusImportEntry } from "./prompt-corpus";
export {
  BuiltinContentDB,
  BUILTIN_CONTENT_SCHEMA,
  migrateBuiltinContent,
} from "./builtin-content";
export {
  PromptSessionDB,
  PROMPT_SESSIONS_SCHEMA,
  migratePromptSessions,
} from "./prompt-sessions";
export { PromptAssetDB } from "./prompt-assets";
export {
  PromptWritingPresetDB,
  PROMPT_WRITING_PRESET_SCHEMA,
  PROMPT_WRITING_METHODOLOGIES,
  PROMPT_WRITING_TARGETS,
  PROMPT_WRITING_VALIDATION_STATUSES,
  migratePromptWritingPresets,
} from "./prompt-writing-preset";
export type {
  BuiltinPromptWritingPresetSeed,
  PromptWritingPresetRow,
} from "./prompt-writing-preset";
export { FolderDB } from "./folder";
export { SkillDB } from "./skill";
export { SkillMetadataDB } from "./skill-metadata";
export { VersionImportConflictError } from "./version-import";
export { RuleDB } from "./rule";
export { StoragePublicationDB } from "./storage-publication";
export { SyncTargetDB, SYNC_TARGET_SCHEMA_VERSION, type SyncTargetRow } from "./sync-target";
export { AgentProviderProfileDB } from "./agent-provider-profile";
export {
  CanonicalResourceDB,
  type CanonicalResourceRecord,
} from "./canonical-resource";
export { AgentSessionIndexDB } from "./agent-session-index";
export { AgentConversationDB } from "./agent-conversation";

export { PromptTestHistoryDB } from "./prompt-test-history";
