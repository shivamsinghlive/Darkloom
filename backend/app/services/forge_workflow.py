from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from app.core.config import settings
from app.models.schemas import (
    AgentStage,
    ForgeApproveBriefRequest,
    ForgeBriefCreateRequest,
    ForgeBriefRecord,
    ForgeFidelityGoalRecord,
    ForgeTaskPlanUpdateRequest,
    ForgeTaskRecord,
    IntakeSource,
    JiraTicket,
    OpenQuestion,
)
from app.services.airtable import airtable_service
from app.services.code_workspace import code_workspace_service
from app.services.forge_codegen import forge_codegen_service
from app.services.forge_qa import forge_qa_service
from app.services.forge_storage import brief_store, goal_store, task_store
from app.services.jira import jira_service
from app.services.subconscious import subconscious_client


class ForgeWorkflowService:
    stage_template = [
        "brief_intake",
        "strategy_analysis",
        "task_breakdown",
        "fidelity_check",
        "jira_sync",
        "implementation_planning",
        "code_generation",
        "qa_validation",
    ]

    async def create_brief(self, request: ForgeBriefCreateRequest, sources: list[IntakeSource]) -> ForgeBriefRecord:
        now = datetime.now(UTC)
        brief = ForgeBriefRecord(
            brief_id=f"brief_{uuid4().hex[:12]}",
            title=request.title,
            product_area=request.product_area,
            repo_path=request.repo_path,
            requester_name=request.requester_name,
            status="awaiting_clarification",
            raw_request_text=request.description_text,
            sources=sources,
            created_at=now,
            updated_at=now,
            stage_log=[AgentStage(name=stage) for stage in self.stage_template],
        )

        self._mark(brief, "brief_intake", "running", "Normalizing multimodal request into a structured brief.")
        intake_result = await subconscious_client.json_task(
            (
                "You turn multimodal product requests into structured execution briefs. "
                "Return valid JSON with EXACTLY these keys: "
                "structured_brief (a single string in markdown), "
                "open_questions (an array of objects with string keys: question, reason). "
                "Do NOT nest structured_brief as an object. It must be a string."
            ),
            self._brief_prompt(request, sources),
            {
                "structured_brief": self._structured_brief(request, sources),
                "open_questions": [question.model_dump() for question in self._open_questions(request, sources)],
            },
        )
        brief.structured_brief = self._coerce_to_string(intake_result.get("structured_brief"))
        brief.open_questions = self._coerce_open_questions(intake_result.get("open_questions"))
        self._mark(brief, "brief_intake", "completed", f"Structured brief created with {len(brief.open_questions)} open questions.")

        # ---- Parallelize strategy + health-score (both depend only on the structured brief) ----
        # Cuts initial parse latency roughly in half (~30s instead of ~50–60s).
        self._mark(brief, "strategy_analysis", "running", "Analyzing stakeholders, risks, and dependencies.")
        strategy_task = subconscious_client.json_task(
            (
                "You are a product strategy analyst. Return valid JSON with keys: "
                "strategy_summary, risks, stakeholders, dependencies. "
                "risks, stakeholders, and dependencies must be arrays of strings."
            ),
            self._strategy_prompt(request, brief.structured_brief),
            {
                "strategy_summary": self._strategy_summary(request),
                "risks": self._risks(request),
                "stakeholders": self._stakeholders(request),
                "dependencies": self._dependencies(request),
            },
            max_tokens=3000,
        )
        score_task = self._compute_health_score(brief)
        strategy_result, score_pair = await asyncio.gather(strategy_task, score_task)

        brief.strategy_summary = self._coerce_to_string(strategy_result.get("strategy_summary"))
        brief.risks = self._coerce_string_list(strategy_result.get("risks"))
        brief.stakeholders = self._coerce_string_list(strategy_result.get("stakeholders"))
        brief.dependencies = self._coerce_string_list(strategy_result.get("dependencies"))
        self._mark(brief, "strategy_analysis", "completed", "Strategy analysis captured for PM review.")

        # Brief Health Score (the demo's red→green moment)
        score, reason = score_pair
        brief.health_score = score
        brief.health_score_reason = reason

        brief.airtable_record_id = await airtable_service.sync_brief(brief)
        brief_store.save(brief)
        return brief

    async def approve_brief(self, brief_id: str, approval: ForgeApproveBriefRequest) -> ForgeBriefRecord:
        brief = brief_store.load(brief_id)
        answers_by_question = {answer.question.strip(): answer.answer.strip() for answer in approval.answers}
        updated_questions: list[OpenQuestion] = []
        for question in brief.open_questions:
            answer = answers_by_question.get(question.question.strip(), question.answer)
            updated_questions.append(question.model_copy(update={"answer": answer}))
        brief.open_questions = updated_questions
        brief.requester_name = approval.reviewer_name or brief.requester_name
        brief.status = "approved"
        self._mark(brief, "brief_intake", "completed", "Clarifications resolved and brief approved.")

        # Re-score after answers — this is the climb.
        score, reason = await self._compute_health_score(brief)
        brief.health_score = score
        brief.health_score_reason = reason

        brief.airtable_record_id = await airtable_service.sync_brief(brief)
        brief_store.save(brief)
        return brief

    async def _compute_health_score(self, brief: ForgeBriefRecord) -> tuple[int, str]:
        """Score the brief 0–100 on readiness to drive engineering.

        Deducts for vague deadlines, missing metrics, unclear scope, blank
        answers, etc. Returns (score, one-sentence reasoning). The reasoning
        is shown in the UI tooltip and helps PMs improve the brief.
        """
        unanswered = sum(1 for q in brief.open_questions if not (q.answer or "").strip())
        answered_block = "\n".join(
            f"- Q: {q.question}\n  A: {q.answer or '(unanswered)'}" for q in brief.open_questions
        ) or "(no open questions)"

        system_prompt = (
            "You are the Brief Health Scorer. Score a product brief from 0 to 100 on its "
            "readiness to drive an engineering project. Return ONLY valid JSON with keys: "
            "score (integer 0-100) and reason (one short sentence).\n\n"
            "RUBRIC — deduct from 100:\n"
            "- Missing or vague deadline: -10\n"
            "- No success metric: -10\n"
            "- Stakeholders unclear: -10\n"
            "- Scope boundaries unclear: -15\n"
            "- No platform/stack constraint: -5\n"
            "- No customer segment named: -10\n"
            "- Open questions left blank: -20 (only if blank questions exist)\n"
            "Floor 0, ceiling 100. Be honest, not flattering."
        )
        user_prompt = (
            f"BRIEF TITLE: {brief.title}\n"
            f"STRUCTURED BRIEF:\n{brief.structured_brief}\n\n"
            f"OPEN QUESTIONS & ANSWERS:\n{answered_block}\n\n"
            f"UNANSWERED QUESTION COUNT: {unanswered}"
        )

        # Deterministic fallback — used when Subconscious is unset OR returns bad JSON.
        # Approximates the rubric so the demo still produces the red→green moment.
        fallback_score = 100
        fallback_notes: list[str] = []
        if not brief.structured_brief.strip():
            fallback_score -= 30
            fallback_notes.append("brief is empty")
        if unanswered > 0:
            fallback_score -= 20
            fallback_notes.append(f"{unanswered} open questions unanswered")
        if "deadline" not in brief.structured_brief.lower() and "by " not in brief.structured_brief.lower():
            fallback_score -= 10
            fallback_notes.append("no explicit deadline")
        if "metric" not in brief.structured_brief.lower() and "target" not in brief.structured_brief.lower():
            fallback_score -= 10
            fallback_notes.append("no success metric")
        fallback_score = max(0, min(100, fallback_score))
        fallback_reason = ("; ".join(fallback_notes) or "brief looks clear").capitalize() + "."

        result = await subconscious_client.json_task(
            system_prompt,
            user_prompt,
            {"score": fallback_score, "reason": fallback_reason},
            max_tokens=2000,
        )
        try:
            score = int(result.get("score", fallback_score))
        except (TypeError, ValueError):
            score = fallback_score
        score = max(0, min(100, score))
        reason = str(result.get("reason") or fallback_reason).strip() or fallback_reason
        return score, reason

    async def generate_tasks(self, brief_id: str) -> tuple[ForgeBriefRecord, list[ForgeTaskRecord], list[ForgeFidelityGoalRecord]]:
        brief = brief_store.load(brief_id)
        if brief.status != "approved":
            raise ValueError("Brief must be approved before task generation.")

        self._mark(brief, "task_breakdown", "running", "Breaking approved brief into execution tasks.")
        task_result = await subconscious_client.json_task(
            (
                "You are a senior tech lead breaking a product brief into shippable engineering tasks. "
                "Generate 4 to 8 SPECIFIC, DISTINCT tasks. Every task must:\n"
                "- Have a unique, concrete title (e.g. 'Implement multi-item cart subtotal + quantity editing', "
                "not 'Finalize scope').\n"
                "- Have a SUMMARY of 2-4 sentences describing exactly what gets built and why, grounded in the brief.\n"
                "- Have 3-5 specific acceptance criteria written as 'Given X, when Y, then Z'.\n"
                "- Cover a DIFFERENT slice of the brief — no two tasks should overlap in scope.\n"
                "- Reference the brief's risks and answered open questions in the summary where relevant.\n\n"
                "Do NOT generate generic boilerplate tasks like 'Finalize scope' or 'Create checkpoints'. "
                "Every task is something a developer could open and start building today.\n\n"
                "Return ONLY valid JSON: { \"tasks\": [ { title, summary, acceptance_criteria } ] } — "
                "acceptance_criteria is an array of strings."
            ),
            self._task_prompt(brief),
            {"tasks": self._task_blueprints(brief)},
            max_tokens=5000,
        )
        task_blueprints = self._coerce_task_blueprints(task_result.get("tasks"))
        tasks: list[ForgeTaskRecord] = []
        now = datetime.now(UTC)
        for blueprint in task_blueprints:
            task = ForgeTaskRecord(
                task_id=f"task_{uuid4().hex[:12]}",
                brief_id=brief.brief_id,
                title=blueprint["title"],
                summary=blueprint["summary"],
                acceptance_criteria=blueprint["acceptance_criteria"],
                status="ready",
                created_at=now,
                updated_at=now,
            )
            task.airtable_record_id = await airtable_service.sync_task(task, brief.airtable_record_id)
            task_store.save(task)
            tasks.append(task)
        brief.task_ids = [task.task_id for task in tasks]
        self._mark(brief, "task_breakdown", "completed", f"Generated {len(tasks)} linked task records.")

        self._mark(brief, "fidelity_check", "running", "Scoring task coverage against original goals.")
        goals_result = await subconscious_client.json_task(
            (
                "You are a fidelity reviewer. Return valid JSON with key goals, where goals is an array of objects "
                "with keys: statement, coverage_score, gap_notes, linked_task_titles. gap_notes must be an array of strings."
            ),
            self._fidelity_prompt(brief, tasks),
            {"goals": self._fallback_goal_payloads(brief, tasks)},
        )
        goals_payload = goals_result["goals"]
        goals = self._build_goals_from_payloads(brief, tasks, goals_payload)
        for goal in goals:
            task_airtable_ids = [
                next((task.airtable_record_id for task in tasks if task.task_id == task_id), None)
                for task_id in goal.linked_task_ids
            ]
            filtered_ids = [record_id for record_id in task_airtable_ids if record_id]
            goal.airtable_record_id = await airtable_service.sync_goal(goal, brief.airtable_record_id, filtered_ids)
            goal_store.save(goal)
        brief.fidelity_goal_ids = [goal.goal_id for goal in goals]
        self._mark(brief, "fidelity_check", "completed", f"Generated {len(goals)} fidelity goals.")

        brief.status = "tasks_generated"
        brief.airtable_record_id = await airtable_service.sync_brief(brief)
        brief_store.save(brief)
        return brief, tasks, goals

    def get_bundle(self, brief_id: str) -> tuple[ForgeBriefRecord, list[ForgeTaskRecord], list[ForgeFidelityGoalRecord]]:
        brief = brief_store.load(brief_id)
        tasks = [task_store.load(task_id) for task_id in brief.task_ids]
        goals = [goal_store.load(goal_id) for goal_id in brief.fidelity_goal_ids]
        return brief, tasks, goals

    async def sync_jira_and_generate_plans(
        self,
        brief_id: str,
    ) -> tuple[ForgeBriefRecord, list[ForgeTaskRecord], list[ForgeFidelityGoalRecord]]:
        brief, tasks, goals = self.get_bundle(brief_id)
        if brief.status not in {"tasks_generated", "plans_ready", "in_progress"}:
            raise ValueError("Tasks must exist before Jira sync and implementation planning.")

        self._mark(brief, "jira_sync", "running", "Creating Jira issues for generated tasks.")
        jira_results: list[JiraTicket] = []
        for task in tasks:
            description = self._build_jira_description(brief, task, goals)
            jira_ticket = await jira_service.create_ticket(
                summary=task.title,
                description=description,
            )
            task.jira_ticket_key = jira_ticket.key
            task.jira_url = jira_ticket.url
            jira_results.append(jira_ticket)
            task.airtable_record_id = await airtable_service.sync_task(task, brief.airtable_record_id)
            task_store.save(task)
        self._mark(brief, "jira_sync", "completed", f"Created or linked {len(jira_results)} Jira tickets.")

        self._mark(brief, "implementation_planning", "running", "Generating detailed implementation plans per task.")
        plan_result = await subconscious_client.json_task(
            (
                "You are an implementation planning agent. Return valid JSON with key task_plans, "
                "where task_plans is an array of objects with keys: task_title and implementation_plan."
            ),
            self._implementation_plan_prompt(brief, tasks, goals),
            {"task_plans": self._fallback_task_plans(tasks)},
        )
        plans_by_title = {item["task_title"]: item["implementation_plan"] for item in plan_result["task_plans"]}
        for task in tasks:
            task.implementation_plan = plans_by_title.get(task.title, task.implementation_plan or self._single_fallback_plan(task))
            task.status = "planned"
            task.airtable_record_id = await airtable_service.sync_task(task, brief.airtable_record_id)
            task_store.save(task)
        self._mark(brief, "implementation_planning", "completed", "Implementation plans are ready for human review.")

        brief.status = "plans_ready"
        brief.airtable_record_id = await airtable_service.sync_brief(brief)
        brief_store.save(brief)
        return brief, tasks, goals

    async def update_task_plan(
        self,
        task_id: str,
        payload: ForgeTaskPlanUpdateRequest,
    ) -> tuple[ForgeBriefRecord, list[ForgeTaskRecord], list[ForgeFidelityGoalRecord]]:
        task = task_store.load(task_id)
        task.implementation_plan = payload.implementation_plan
        task.status = "in_review"
        brief = brief_store.load(task.brief_id)
        task.airtable_record_id = await airtable_service.sync_task(task, brief.airtable_record_id)
        task_store.save(task)
        if brief.status == "plans_ready":
            brief.status = "in_progress"
            brief.airtable_record_id = await airtable_service.sync_brief(brief)
            brief_store.save(brief)
        return self.get_bundle(brief.brief_id)

    async def generate_code(
        self,
        brief_id: str,
    ) -> tuple[ForgeBriefRecord, list[ForgeTaskRecord], list[ForgeFidelityGoalRecord]]:
        brief, tasks, goals = self.get_bundle(brief_id)
        if brief.status not in {"plans_ready", "in_progress", "code_generated", "qa_complete"}:
            raise ValueError("Implementation plans must be ready before code generation.")

        repo_path = Path(brief.repo_path or settings.target_repo_path)
        self._mark(brief, "code_generation", "running", "Generating repo-aware code changes for approved tasks.")
        changes_by_title = await forge_codegen_service.generate_for_tasks(brief, tasks, repo_path)
        for task in tasks:
            task.code_changes = changes_by_title.get(task.title, [])
            task.applied_files = code_workspace_service.apply(repo_path, task.code_changes) if task.code_changes else []
            task.status = "implemented"
            task.airtable_record_id = await airtable_service.sync_task(task, brief.airtable_record_id)
            task_store.save(task)
        self._mark(brief, "code_generation", "completed", f"Applied generated code changes for {len(tasks)} tasks.")
        brief.status = "code_generated"
        brief.airtable_record_id = await airtable_service.sync_brief(brief)
        brief_store.save(brief)
        return brief, tasks, goals

    async def run_qa(
        self,
        brief_id: str,
    ) -> tuple[ForgeBriefRecord, list[ForgeTaskRecord], list[ForgeFidelityGoalRecord]]:
        brief, tasks, goals = self.get_bundle(brief_id)
        if brief.status not in {"code_generated", "qa_complete"}:
            raise ValueError("Code generation must complete before QA validation.")

        repo_path = Path(brief.repo_path or settings.target_repo_path)
        self._mark(brief, "qa_validation", "running", "Running QA validation on the target repository.")
        overall, results = forge_qa_service.run(repo_path)
        for task in tasks:
            task.test_status = overall
            task.test_results = results
            task.status = "tested" if overall == "passed" else "qa_failed"
            task.airtable_record_id = await airtable_service.sync_task(task, brief.airtable_record_id)
            task_store.save(task)
        self._mark(
            brief,
            "qa_validation",
            "completed" if overall == "passed" else "failed",
            "QA validation passed." if overall == "passed" else "QA validation found failures or skipped commands.",
        )
        brief.status = "qa_complete"
        brief.airtable_record_id = await airtable_service.sync_brief(brief)
        brief_store.save(brief)
        return brief, tasks, goals

    def _structured_brief(self, request: ForgeBriefCreateRequest, sources: list[IntakeSource]) -> str:
        attachments = ", ".join(source.name for source in sources) or "no attachments"
        return (
            f"Objective: Execute {request.title} for the {request.product_area} team.\n"
            f"Scope summary: {request.description_text or 'No written brief provided yet.'}\n"
            f"Input artifacts: {attachments}.\n"
            "Expected outcome: create an execution-ready plan with approvals, linked tasks, and implementation context."
        )

    def _brief_prompt(self, request: ForgeBriefCreateRequest, sources: list[IntakeSource]) -> str:
        attachments = "\n".join(
            f"- {source.name} ({source.kind}): {source.extracted_text}" for source in sources
        ) or "- No attachments"
        return (
            f"Title: {request.title}\n"
            f"Product Area: {request.product_area}\n"
            f"Requester: {request.requester_name or 'Unknown'}\n"
            f"Repo Path: {request.repo_path or 'Not provided'}\n"
            f"Description:\n{request.description_text}\n\n"
            f"Attachments:\n{attachments}\n"
        )

    def _open_questions(self, request: ForgeBriefCreateRequest, sources: list[IntakeSource]) -> list[OpenQuestion]:
        questions = [
            OpenQuestion(
                question="What does success look like for this brief in one sentence?",
                reason="The delivery agents need a crisp success metric before planning work.",
            ),
            OpenQuestion(
                question="Are there any deadlines, launches, or sequencing constraints the team must honor?",
                reason="Execution sequencing depends on timing constraints and dependencies.",
            ),
        ]
        if not request.repo_path:
            questions.append(
                OpenQuestion(
                    question="Which repository or codebase should Forge use for implementation?",
                    reason="The code generation and test agents need a target repo before implementation starts.",
                )
            )
        if not request.description_text and not sources:
            questions.append(
                OpenQuestion(
                    question="Can you add more context or source material for the brief?",
                    reason="The brief is currently too sparse for reliable task generation.",
                )
            )
        return questions

    def _strategy_summary(self, request: ForgeBriefCreateRequest) -> str:
        return (
            f"Forge should treat {request.title} as a cross-functional initiative for {request.product_area}. "
            "Start by resolving scope ambiguity, then align implementation, review, and QA around the approved brief."
        )

    def _strategy_prompt(self, request: ForgeBriefCreateRequest, structured_brief: str) -> str:
        return (
            f"Brief title: {request.title}\n"
            f"Product area: {request.product_area}\n"
            f"Structured brief:\n{structured_brief}\n"
        )

    def _risks(self, request: ForgeBriefCreateRequest) -> list[str]:
        base_risks = [
            "Ambiguous scope could create low-fidelity tasks.",
            "Missing approval answers could push implementation in the wrong direction.",
        ]
        if request.repo_path:
            base_risks.append("Repository-specific constraints may affect implementation complexity.")
        return base_risks

    def _stakeholders(self, request: ForgeBriefCreateRequest) -> list[str]:
        stakeholders = ["PM", "Engineering lead", "Developer"]
        if "founder" in request.description_text.lower():
            stakeholders.append("Founder")
        return stakeholders

    def _dependencies(self, request: ForgeBriefCreateRequest) -> list[str]:
        dependencies = ["Approved brief answers", "Airtable records", "Jira sync"]
        if request.repo_path:
            dependencies.append("Repository access")
        return dependencies

    def _task_blueprints(self, brief: ForgeBriefRecord) -> list[dict]:
        open_question_answers = [
            f"- {question.question}: {question.answer or 'Pending answer'}"
            for question in brief.open_questions
        ]
        context_suffix = "\n".join(open_question_answers)
        return [
            {
                "title": f"{brief.title}: Finalize clarified scope",
                "summary": (
                    "Convert approved brief answers into a locked implementation scope.\n"
                    f"{context_suffix}"
                ),
                "acceptance_criteria": [
                    "All open questions are answered in Airtable.",
                    "Success metric is explicit and reviewable.",
                    "Dependencies and stakeholders are linked to the brief.",
                ],
            },
            {
                "title": f"{brief.title}: Prepare implementation-ready task plan",
                "summary": (
                    "Create the engineering work breakdown and attach acceptance criteria, risks, and sequencing notes."
                ),
                "acceptance_criteria": [
                    "Each task maps to a brief goal.",
                    "Risks are represented in task details.",
                    "Implementation order is clear for developers.",
                ],
            },
            {
                "title": f"{brief.title}: Create review and QA checkpoints",
                "summary": (
                    "Add explicit review, implementation, and testing checkpoints so the later Forge agents can execute safely."
                ),
                "acceptance_criteria": [
                    "Human review step is defined before code generation.",
                    "Testing expectations are captured per task.",
                    "Fidelity goals can be scored against generated work.",
                ],
            },
        ]

    def _task_prompt(self, brief: ForgeBriefRecord) -> str:
        answered_questions = "\n".join(
            f"- {question.question}: {question.answer or 'Pending'}" for question in brief.open_questions
        )
        return (
            f"Title: {brief.title}\n"
            f"Product area: {brief.product_area}\n"
            f"Structured brief:\n{brief.structured_brief}\n\n"
            f"Strategy summary:\n{brief.strategy_summary}\n\n"
            f"Risks: {', '.join(brief.risks)}\n"
            f"Dependencies: {', '.join(brief.dependencies)}\n"
            f"Answered questions:\n{answered_questions}\n"
        )

    def _fidelity_goals(
        self,
        brief: ForgeBriefRecord,
        tasks: list[ForgeTaskRecord],
    ) -> list[ForgeFidelityGoalRecord]:
        now = datetime.now(UTC)
        statements = [
            "The task set fully captures the original business goal and success metric.",
            "The plan protects against the identified risks and dependencies.",
            "The workflow preserves a strong human review gate before implementation.",
        ]
        goals: list[ForgeFidelityGoalRecord] = []
        for index, statement in enumerate(statements):
            linked_tasks = [task.task_id for task in tasks[max(0, index - 1): index + 2]] or [task.task_id for task in tasks]
            goals.append(
                ForgeFidelityGoalRecord(
                    goal_id=f"goal_{uuid4().hex[:12]}",
                    brief_id=brief.brief_id,
                    statement=statement,
                    coverage_score=0.92 if index < 2 else 0.88,
                    gap_notes=["Add deeper implementation detail during the later planning agent stage."],
                    linked_task_ids=linked_tasks,
                    created_at=now,
                    updated_at=now,
                )
            )
        return goals

    def _fallback_goal_payloads(self, brief: ForgeBriefRecord, tasks: list[ForgeTaskRecord]) -> list[dict]:
        goals = self._fidelity_goals(brief, tasks)
        task_title_by_id = {task.task_id: task.title for task in tasks}
        return [
            {
                "statement": goal.statement,
                "coverage_score": goal.coverage_score,
                "gap_notes": goal.gap_notes,
                "linked_task_titles": [task_title_by_id[task_id] for task_id in goal.linked_task_ids if task_id in task_title_by_id],
            }
            for goal in goals
        ]

    def _fidelity_prompt(self, brief: ForgeBriefRecord, tasks: list[ForgeTaskRecord]) -> str:
        tasks_block = "\n\n".join(
            (
                f"Title: {task.title}\n"
                f"Summary: {task.summary}\n"
                f"Acceptance Criteria:\n" + "\n".join(f"- {item}" for item in task.acceptance_criteria)
            )
            for task in tasks
        )
        return (
            f"Structured brief:\n{brief.structured_brief}\n\n"
            f"Strategy summary:\n{brief.strategy_summary}\n\n"
            f"Risks: {', '.join(brief.risks)}\n"
            f"Dependencies: {', '.join(brief.dependencies)}\n\n"
            f"Generated tasks:\n{tasks_block}\n"
        )

    def _build_goals_from_payloads(
        self,
        brief: ForgeBriefRecord,
        tasks: list[ForgeTaskRecord],
        payloads: list[dict],
    ) -> list[ForgeFidelityGoalRecord]:
        now = datetime.now(UTC)
        task_id_by_title = {task.title: task.task_id for task in tasks}
        goals: list[ForgeFidelityGoalRecord] = []
        for payload in payloads:
            linked_ids = [
                task_id_by_title[title]
                for title in payload.get("linked_task_titles", [])
                if title in task_id_by_title
            ] or [task.task_id for task in tasks[:2]]
            goals.append(
                ForgeFidelityGoalRecord(
                    goal_id=f"goal_{uuid4().hex[:12]}",
                    brief_id=brief.brief_id,
                    statement=payload["statement"],
                    coverage_score=payload.get("coverage_score"),
                    gap_notes=payload.get("gap_notes", []),
                    linked_task_ids=linked_ids,
                    created_at=now,
                    updated_at=now,
                )
            )
        return goals

    def _implementation_plan_prompt(
        self,
        brief: ForgeBriefRecord,
        tasks: list[ForgeTaskRecord],
        goals: list[ForgeFidelityGoalRecord],
    ) -> str:
        tasks_block = "\n\n".join(
            (
                f"Task Title: {task.title}\n"
                f"Summary: {task.summary}\n"
                f"Acceptance Criteria:\n" + "\n".join(f"- {item}" for item in task.acceptance_criteria)
            )
            for task in tasks
        )
        goals_block = "\n".join(f"- {goal.statement}" for goal in goals)
        return (
            f"Brief:\n{brief.structured_brief}\n\n"
            f"Strategy Summary:\n{brief.strategy_summary}\n\n"
            f"Risks: {', '.join(brief.risks)}\n"
            f"Dependencies: {', '.join(brief.dependencies)}\n"
            f"Fidelity Goals:\n{goals_block}\n\n"
            f"Tasks:\n{tasks_block}\n"
        )

    def _fallback_task_plans(self, tasks: list[ForgeTaskRecord]) -> list[dict]:
        return [
            {
                "task_title": task.title,
                "implementation_plan": self._single_fallback_plan(task),
            }
            for task in tasks
        ]

    def _single_fallback_plan(self, task: ForgeTaskRecord) -> str:
        criteria = "\n".join(f"- {item}" for item in task.acceptance_criteria)
        return (
            "1. Review the linked brief, risks, and dependencies in Airtable.\n"
            f"2. Implement the task scope described here: {task.summary}\n"
            "3. Update or create the necessary application files in the target repository.\n"
            "4. Add or update tests that validate the behavior.\n"
            "5. Confirm the acceptance criteria below are satisfied before review.\n\n"
            f"Acceptance Criteria:\n{criteria}"
        )

    def _build_jira_description(
        self,
        brief: ForgeBriefRecord,
        task: ForgeTaskRecord,
        goals: list[ForgeFidelityGoalRecord],
    ) -> str:
        """Compose a per-ticket Jira description that's unique to this task.

        Each ticket includes:
          - This task's own summary (already different per task — the LLM
            produced it for *this* slice of the brief).
          - This task's acceptance criteria.
          - The fidelity goals this task should satisfy (subset, not all).
          - The risks from the brief that touch this work.
          - A back-link to the parent brief context so engineers can trace
            why this ticket exists.

        Boilerplate is kept minimal so the ticket reads as a distinct,
        actionable spec — not a copy-pasted footer.
        """
        # Try to find the goals most relevant to THIS task by title overlap.
        task_words = {w.lower() for w in task.title.split() if len(w) > 3}
        relevant_goals: list[ForgeFidelityGoalRecord] = []
        for goal in goals:
            goal_words = {w.lower() for w in goal.statement.split() if len(w) > 3}
            if task_words & goal_words:
                relevant_goals.append(goal)

        # Pick risks that share a keyword with the task title or summary.
        haystack = (task.title + " " + task.summary).lower()
        relevant_risks = [r for r in brief.risks if any(w.lower() in haystack for w in r.split() if len(w) > 4)]
        if not relevant_risks and brief.risks:
            relevant_risks = brief.risks[:1]  # at least one for context

        parts: list[str] = []
        if task.summary:
            parts.append(task.summary.strip())

        if task.acceptance_criteria:
            parts.append("Acceptance criteria:")
            parts.extend(f"  • {ac}" for ac in task.acceptance_criteria)

        if relevant_goals:
            parts.append("Original goals this addresses:")
            parts.extend(f"  • {g.statement}" for g in relevant_goals[:3])

        if relevant_risks:
            parts.append("Risks to design against:")
            parts.extend(f"  • {r}" for r in relevant_risks[:3])

        # Pull a short context snippet from the brief (first 400 chars after the title)
        brief_snippet = brief.structured_brief.strip()
        if brief_snippet:
            # Skip the first heading line if present, keep it short.
            stripped = brief_snippet[:600]
            parts.append("Brief context:")
            parts.append(stripped + ("…" if len(brief_snippet) > 600 else ""))

        parts.append(f"Source: ousia.sh brief {brief.brief_id} · requester {brief.requester_name or 'unknown'}")
        return "\n\n".join(parts)

    def _mark(self, brief: ForgeBriefRecord, stage_name: str, status: str, summary: str) -> None:
        for stage in brief.stage_log:
            if stage.name == stage_name:
                stage.status = status
                stage.summary = summary
                break

    # ----- LLM output sanitizers ------------------------------------------
    # The TIM model is creative with shapes. Coerce defensively so a malformed
    # response never crashes the pipeline.

    @staticmethod
    def _coerce_to_string(value) -> str:
        if value is None:
            return ""
        if isinstance(value, str):
            return value
        if isinstance(value, (dict, list)):
            try:
                import json as _json
                return _json.dumps(value, indent=2, ensure_ascii=False)
            except Exception:
                return str(value)
        return str(value)

    @classmethod
    def _coerce_string_list(cls, value) -> list[str]:
        if value is None:
            return []
        if isinstance(value, list):
            return [cls._coerce_to_string(item) for item in value if item is not None]
        if isinstance(value, str):
            return [value]
        return [cls._coerce_to_string(value)]

    @classmethod
    def _coerce_task_blueprints(cls, value) -> list[dict]:
        """Normalize the LLM's task array into a clean list of dicts.

        Accepts: array of dicts with title/summary/acceptance_criteria (with
        variant keys), or arrays of strings (treated as titles). Anything
        unusable is dropped rather than crashing the workflow.
        """
        if not isinstance(value, list):
            return []
        out: list[dict] = []
        for item in value:
            if isinstance(item, dict):
                title = cls._coerce_to_string(item.get("title") or item.get("name") or "").strip()
                if not title:
                    continue
                summary = cls._coerce_to_string(
                    item.get("summary") or item.get("description") or item.get("details") or ""
                ).strip()
                ac_raw = item.get("acceptance_criteria") or item.get("acceptance") or []
                ac = cls._coerce_string_list(ac_raw)
                out.append({"title": title[:200], "summary": summary, "acceptance_criteria": ac})
            elif isinstance(item, str) and item.strip():
                out.append({"title": item.strip()[:200], "summary": "", "acceptance_criteria": []})
        return out

    @classmethod
    def _coerce_open_questions(cls, value) -> list[OpenQuestion]:
        if not value or not isinstance(value, list):
            return []
        out: list[OpenQuestion] = []
        for item in value:
            if isinstance(item, dict):
                q = cls._coerce_to_string(item.get("question") or item.get("q") or item.get("text"))
                r = cls._coerce_to_string(item.get("reason") or item.get("why") or "")
                a = item.get("answer")
                if q:
                    out.append(OpenQuestion(question=q, reason=r, answer=a if isinstance(a, str) else None))
            elif isinstance(item, str) and item.strip():
                out.append(OpenQuestion(question=item.strip(), reason=""))
        return out


forge_workflow_service = ForgeWorkflowService()
