-- Tables no code reads or writes (owner ruling 2026-12-21). Rows go with them: the deploy's backup is the only copy.
-- Runs before db push, which refuses to drop a table that still has rows. Idempotent.
-- Never written; pointed at IntelligenceBriefing. Takes its foreign key and index along.
ALTER TABLE IF EXISTS "IntelligenceAlert" DROP COLUMN IF EXISTS "briefingId";

DROP TABLE IF EXISTS
  "DiplomaticChannelParticipant",
  "DiplomaticChannel",
  "EmbassyUpgrade",
  "MeetingActionItem",
  "MeetingDecision",
  "MeetingAttendance",
  "MeetingAgendaItem",
  "CabinetMeeting",
  "ActivitySchedule",
  "ComponentChangeLog",
  "BudgetScenarioCategory",
  "BudgetScenario",
  "IntelligenceRecommendation",
  "IntelligenceBriefing",
  "IntelligenceItem",
  "VitalitySnapshot";
