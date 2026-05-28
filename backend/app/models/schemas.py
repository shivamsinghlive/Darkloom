from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


AttachmentKind = Literal["text", "pdf", "image", "audio", "unknown"]
StageStatus = Literal["pending", "running", "completed", "failed"]
RunStatus = Literal["queued", "running", "completed", "failed"]


class IntakeSource(BaseModel):
    kind: AttachmentKind
    name: str
    mime_type: str | None = None
    extracted_text: str = ""
    storage_path: str | None = None


class IntakeRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    product_area: str = Field(..., min_length=2, max_length=100)
    repo_path: str | None = None
    description_text: str = Field(default="", max_length=20000)


class AgentStage(BaseModel):
    name: str
    status: StageStatus = "pending"
    summary: str = ""


class JiraTicket(BaseModel):
    key: str
    summary: str
    description: str
    url: str | None = None
    status: str = "created"


class CodeChange(BaseModel):
    path: str
    action: Literal["create", "update", "append"]
    content: str
    summary: str


class RunResult(BaseModel):
    run_id: str
    status: RunStatus = "queued"
    created_at: datetime
    updated_at: datetime
    request: IntakeRequest
    sources: list[IntakeSource] = Field(default_factory=list)
    repo_context_summary: str = ""
    normalized_brief: str = ""
    jira_tickets: list[JiraTicket] = Field(default_factory=list)
    code_changes: list[CodeChange] = Field(default_factory=list)
    stage_log: list[AgentStage] = Field(default_factory=list)
    error: str | None = None


class PipelineResponse(BaseModel):
    run: RunResult


class ApplyChangesResponse(BaseModel):
    run_id: str
    applied_files: list[str]
    target_repo_path: str


ForgeBriefStatus = Literal[
    "draft",
    "awaiting_clarification",
    "approved",
    "tasks_generated",
    "plans_ready",
    "in_progress",
    "code_generated",
    "qa_complete",
]
ForgeTaskStatus = Literal["draft", "ready", "planned", "in_review", "implemented", "tested", "qa_failed"]
FieldType = Literal["singleLineText", "longText", "singleSelect", "multipleSelects", "link", "number", "url", "checkbox"]


class AirtableFieldSchema(BaseModel):
    name: str
    type: FieldType
    description: str
    linked_table: str | None = None


class AirtableTableSchema(BaseModel):
    name: str
    description: str
    fields: list[AirtableFieldSchema]


class AirtableSchemaResponse(BaseModel):
    workspace_name: str
    tables: list[AirtableTableSchema]


class OpenQuestion(BaseModel):
    question: str
    reason: str = ""
    answer: str | None = None


class QuestionAnswer(BaseModel):
    question: str
    answer: str


class ForgeBriefCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    product_area: str = Field(..., min_length=2, max_length=100)
    repo_path: str | None = None
    description_text: str = Field(default="", max_length=20000)
    requester_name: str | None = None


class ForgeBriefRecord(BaseModel):
    brief_id: str
    airtable_record_id: str | None = None
    title: str
    product_area: str
    repo_path: str | None = None
    requester_name: str | None = None
    status: ForgeBriefStatus = "draft"
    raw_request_text: str = ""
    structured_brief: str = ""
    strategy_summary: str = ""
    risks: list[str] = Field(default_factory=list)
    stakeholders: list[str] = Field(default_factory=list)
    dependencies: list[str] = Field(default_factory=list)
    open_questions: list[OpenQuestion] = Field(default_factory=list)
    sources: list[IntakeSource] = Field(default_factory=list)
    task_ids: list[str] = Field(default_factory=list)
    fidelity_goal_ids: list[str] = Field(default_factory=list)
    stage_log: list[AgentStage] = Field(default_factory=list)
    health_score: int | None = None
    health_score_reason: str = ""
    created_at: datetime
    updated_at: datetime


class ForgeTaskRecord(BaseModel):
    task_id: str
    airtable_record_id: str | None = None
    brief_id: str
    title: str
    summary: str
    acceptance_criteria: list[str] = Field(default_factory=list)
    implementation_plan: str = ""
    status: ForgeTaskStatus = "draft"
    jira_ticket_key: str | None = None
    jira_url: str | None = None
    linked_goal_ids: list[str] = Field(default_factory=list)
    code_changes: list[CodeChange] = Field(default_factory=list)
    applied_files: list[str] = Field(default_factory=list)
    test_status: Literal["not_run", "passed", "failed"] = "not_run"
    test_results: str = ""
    created_at: datetime
    updated_at: datetime


class ForgeFidelityGoalRecord(BaseModel):
    goal_id: str
    airtable_record_id: str | None = None
    brief_id: str
    statement: str
    coverage_score: float | None = None
    gap_notes: list[str] = Field(default_factory=list)
    linked_task_ids: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ForgeApproveBriefRequest(BaseModel):
    reviewer_name: str | None = None
    answers: list[QuestionAnswer] = Field(default_factory=list)


class ForgeTaskPlanUpdateRequest(BaseModel):
    implementation_plan: str


class ForgeBriefBundleResponse(BaseModel):
    brief: ForgeBriefRecord
    tasks: list[ForgeTaskRecord] = Field(default_factory=list)
    fidelity_goals: list[ForgeFidelityGoalRecord] = Field(default_factory=list)
