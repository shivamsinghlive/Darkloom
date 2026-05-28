export type StageStatus = "pending" | "running" | "completed" | "failed";

export type AgentStage = {
  name: string;
  status: StageStatus;
  summary: string;
};

export type Source = {
  kind: string;
  name: string;
  mime_type?: string | null;
  extracted_text: string;
  storage_path?: string | null;
};

export type OpenQuestion = {
  question: string;
  reason: string;
  answer?: string | null;
};

export type ForgeBrief = {
  brief_id: string;
  airtable_record_id?: string | null;
  title: string;
  product_area: string;
  repo_path?: string | null;
  requester_name?: string | null;
  status: string;
  raw_request_text: string;
  structured_brief: string;
  strategy_summary: string;
  risks: string[];
  stakeholders: string[];
  dependencies: string[];
  open_questions: OpenQuestion[];
  sources: Source[];
  task_ids: string[];
  fidelity_goal_ids: string[];
  stage_log: AgentStage[];
  health_score?: number | null;
  health_score_reason?: string | null;
  created_at: string;
  updated_at: string;
};

export type ForgeTask = {
  task_id: string;
  airtable_record_id?: string | null;
  brief_id: string;
  title: string;
  summary: string;
  acceptance_criteria: string[];
  implementation_plan: string;
  status: string;
  jira_ticket_key?: string | null;
  jira_url?: string | null;
  linked_goal_ids: string[];
  code_changes: Array<{
    path: string;
    action: "create" | "update" | "append";
    content: string;
    summary: string;
  }>;
  applied_files: string[];
  test_status: "not_run" | "passed" | "failed";
  test_results: string;
  created_at: string;
  updated_at: string;
};

export type ForgeGoal = {
  goal_id: string;
  airtable_record_id?: string | null;
  brief_id: string;
  statement: string;
  coverage_score?: number | null;
  gap_notes: string[];
  linked_task_ids: string[];
  created_at: string;
  updated_at: string;
};

export type ForgeBundle = {
  brief: ForgeBrief;
  tasks: ForgeTask[];
  fidelity_goals: ForgeGoal[];
};

export type AirtableFieldSchema = {
  name: string;
  type: string;
  description: string;
  linked_table?: string | null;
};

export type AirtableTableSchema = {
  name: string;
  description: string;
  fields: AirtableFieldSchema[];
};

export type AirtableSchema = {
  workspace_name: string;
  tables: AirtableTableSchema[];
};
