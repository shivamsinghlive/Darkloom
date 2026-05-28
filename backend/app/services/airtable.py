from __future__ import annotations

import httpx

from app.core.config import settings
from app.models.schemas import ForgeBriefRecord, ForgeFidelityGoalRecord, ForgeTaskRecord


class AirtableService:
    @property
    def configured(self) -> bool:
        return bool(settings.airtable_api_token and settings.airtable_base_id)

    async def sync_brief(self, brief: ForgeBriefRecord) -> str | None:
        fields = {
            "Title": brief.title,
            "Product Area": brief.product_area,
            "Requester": brief.requester_name or "",
            "Status": brief.status,
            "Raw Request Text": brief.raw_request_text,
            "Structured Brief": brief.structured_brief,
            "Open Questions": self._render_open_questions(brief),
            "Strategy Summary": brief.strategy_summary,
            "Risks": brief.risks,
            "Stakeholders": brief.stakeholders,
            "Dependencies": brief.dependencies,
        }
        return await self._create_or_update(settings.airtable_briefs_table, fields, brief.airtable_record_id)

    async def sync_task(self, task: ForgeTaskRecord, brief_airtable_record_id: str | None, goal_airtable_record_ids: list[str] | None = None) -> str | None:
        fields = {
            "Task Name": task.title,
            "Summary": task.summary,
            "Acceptance Criteria": "\n".join(f"- {item}" for item in task.acceptance_criteria),
            "Implementation Plan": task.implementation_plan,
            "Status": task.status,
            "Jira Ticket Key": task.jira_ticket_key or "",
            "Jira URL": task.jira_url or "",
        }
        if brief_airtable_record_id:
            fields["Brief"] = [brief_airtable_record_id]
        if goal_airtable_record_ids:
            fields["Fidelity Goals"] = goal_airtable_record_ids
        return await self._create_or_update(settings.airtable_tasks_table, fields, task.airtable_record_id)

    async def sync_goal(self, goal: ForgeFidelityGoalRecord, brief_airtable_record_id: str | None, task_airtable_record_ids: list[str] | None = None) -> str | None:
        fields = {
            "Goal Statement": goal.statement,
            "Coverage Score": goal.coverage_score,
            "Gap Notes": "\n".join(f"- {note}" for note in goal.gap_notes),
        }
        if brief_airtable_record_id:
            fields["Brief"] = [brief_airtable_record_id]
        if task_airtable_record_ids:
            fields["Tasks"] = task_airtable_record_ids
        return await self._create_or_update(settings.airtable_fidelity_goals_table, fields, goal.airtable_record_id)

    async def _create_or_update(self, table_name: str, fields: dict, record_id: str | None) -> str | None:
        if not self.configured:
            return record_id

        headers = {
            "Authorization": f"Bearer {settings.airtable_api_token}",
            "Content-Type": "application/json",
        }
        url = f"{settings.airtable_base_url}/{settings.airtable_base_id}/{table_name}"
        payload = {"fields": fields}
        async with httpx.AsyncClient(timeout=30) as client:
            if record_id:
                response = await client.patch(f"{url}/{record_id}", headers=headers, json=payload)
            else:
                response = await client.post(url, headers=headers, json=payload)
            response.raise_for_status()
            data = response.json()
        return data.get("id")

    def _render_open_questions(self, brief: ForgeBriefRecord) -> str:
        rows = []
        for item in brief.open_questions:
            rows.append(f"Q: {item.question}")
            rows.append(f"Reason: {item.reason}")
            rows.append(f"Answer: {item.answer or 'Pending'}")
            rows.append("")
        return "\n".join(rows).strip()


airtable_service = AirtableService()
