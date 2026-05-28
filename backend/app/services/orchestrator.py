from __future__ import annotations

from datetime import datetime, UTC
from pathlib import Path
from uuid import uuid4

from app.core.config import settings
from app.models.schemas import AgentStage, IntakeRequest, IntakeSource, RunResult
from app.services.agents import codegen_agent, jira_agent, planner_agent, review_agent
from app.services.repo_context import repo_context_service
from app.services.storage import run_storage


class DeliveryOrchestrator:
    async def run(self, request: IntakeRequest, sources: list[IntakeSource]) -> RunResult:
        now = datetime.now(UTC)
        run = RunResult(
            run_id=uuid4().hex,
            status="running",
            created_at=now,
            updated_at=now,
            request=request,
            sources=sources,
            stage_log=[
                AgentStage(name="intake"),
                AgentStage(name="repo_scan"),
                AgentStage(name="planner"),
                AgentStage(name="jira"),
                AgentStage(name="codegen"),
                AgentStage(name="review"),
            ],
        )
        self._mark(run, "intake", "completed", "Inputs normalized and stored.")
        run_storage.save(run)

        repo_path = Path(request.repo_path or settings.target_repo_path)
        self._mark(run, "repo_scan", "running", "Reading target repository context.")
        run.repo_context_summary = repo_context_service.summarize(repo_path)
        self._mark(run, "repo_scan", "completed", "Repository context captured for planning.")
        run_storage.save(run)

        combined_input = self._build_combined_input(request, sources)
        fallback = self._fallback_plan(request, sources, run.repo_context_summary)
        self._mark(run, "planner", "running", "Creating implementation plan.")
        plan = await planner_agent.run(combined_input, fallback)
        run.normalized_brief = plan["normalized_brief"]
        self._mark(run, "planner", "completed", "Implementation plan created.")
        run_storage.save(run)

        self._mark(run, "jira", "running", "Creating Jira tickets.")
        run.jira_tickets = await jira_agent.run(plan["jira_tickets"])
        self._mark(run, "jira", "completed", f"Created {len(run.jira_tickets)} Jira tickets.")
        run_storage.save(run)

        self._mark(run, "codegen", "running", "Preparing repository changes.")
        generated_changes = codegen_agent.run(plan["code_changes"])
        run.code_changes = review_agent.run(generated_changes)
        self._mark(run, "codegen", "completed", f"Prepared {len(run.code_changes)} code changes.")
        self._mark(run, "review", "completed", "Review agent packaged safe file writes.")
        run.status = "completed"
        run_storage.save(run)
        return run

    def _mark(self, run: RunResult, name: str, status: str, summary: str) -> None:
        for stage in run.stage_log:
            if stage.name == name:
                stage.status = status
                stage.summary = summary
                break

    def _build_combined_input(self, request: IntakeRequest, sources: list[IntakeSource]) -> str:
        source_blocks = []
        for source in sources:
            source_blocks.append(
                f"Source: {source.name}\nKind: {source.kind}\nContent:\n{source.extracted_text}"
            )
        attachments_text = "\n\n".join(source_blocks)
        repo_path = Path(request.repo_path or settings.target_repo_path)
        repo_context = repo_context_service.summarize(repo_path)
        return (
            f"Title: {request.title}\n"
            f"Product area: {request.product_area}\n"
            f"Repository path: {request.repo_path or settings.target_repo_path}\n"
            f"Description:\n{request.description_text}\n\n"
            f"Attachments:\n\n{attachments_text}\n\n"
            f"Repository context:\n{repo_context}\n\n"
            "Return JSON with a concise normalized brief, 2-4 Jira tickets, and concrete code changes. "
            "Prefer updating files that already exist in the target repo over inventing unrelated new files. "
            "Each code change must use one of the actions: create, update, append."
        )

    def _fallback_plan(self, request: IntakeRequest, sources: list[IntakeSource], repo_context: str) -> dict:
        source_names = ", ".join(source.name for source in sources) or "no attachments"
        normalized_brief = (
            f"Build a product-intake control plane for {request.product_area}. "
            f"It must accept text, PDFs, images, and voice notes; use a planner, Jira agent, "
            f"and codegen/reviewer agents; and generate implementation-ready work items. "
            f"Current intake includes {source_names}."
        )
        repo_present = "does not exist yet" not in repo_context and "No recognizable project files found" not in repo_context
        fallback_path = "README.md" if repo_present else "generated/README.md"
        return {
            "normalized_brief": normalized_brief,
            "jira_tickets": [
                {
                    "summary": f"{request.product_area}: Build multimodal intake workflow",
                    "description": normalized_brief,
                },
                {
                    "summary": f"{request.product_area}: Add Jira orchestration",
                    "description": "Create Jira issues from agent output with environment-based auth.",
                },
                {
                    "summary": f"{request.product_area}: Add code change execution pipeline",
                    "description": "Apply reviewed file operations into a configured target repo path.",
                },
            ],
            "code_changes": [
                {
                    "path": fallback_path,
                    "action": "append" if repo_present else "create",
                    "summary": "Persist generated implementation notes in the target repo",
                    "content": (
                        "\n# Generated Implementation Notes\n\n"
                        f"- Request: {request.title}\n"
                        f"- Product area: {request.product_area}\n"
                        "- Architecture: planner, Jira, codegen, reviewer agents.\n"
                    ),
                },
                {
                    "path": "generated/spec.json",
                    "action": "create",
                    "summary": "Persist normalized product brief",
                    "content": (
                        "{\n"
                        f'  "title": "{request.title}",\n'
                        f'  "product_area": "{request.product_area}",\n'
                        f'  "attachment_count": {len(sources)}\n'
                        "}\n"
                    ),
                },
            ],
        }


delivery_orchestrator = DeliveryOrchestrator()
