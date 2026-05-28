from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Body, File, Form, HTTPException, UploadFile

from app.core.config import settings
from app.models.schemas import (
    AirtableSchemaResponse,
    ApplyChangesResponse,
    ForgeApproveBriefRequest,
    ForgeBriefBundleResponse,
    ForgeBriefCreateRequest,
    ForgeTaskPlanUpdateRequest,
    IntakeRequest,
    PipelineResponse,
)
from app.services.airtable_schema import forge_airtable_schema
from app.services.code_workspace import code_workspace_service
from app.services.forge_workflow import forge_workflow_service
from app.services.ingestion import ingestion_service
from app.services.orchestrator import delivery_orchestrator
from app.services.storage import run_storage


router = APIRouter()


@router.post("/runs", response_model=PipelineResponse)
async def create_run(
    title: str = Form(...),
    product_area: str = Form(...),
    description_text: str = Form(""),
    repo_path: str | None = Form(None),
    files: list[UploadFile] = File(default_factory=list),
) -> PipelineResponse:
    request = IntakeRequest(
        title=title,
        product_area=product_area,
        description_text=description_text,
        repo_path=repo_path,
    )
    sources = [await ingestion_service.persist_upload(upload) for upload in files]
    run = await delivery_orchestrator.run(request, sources)
    return PipelineResponse(run=run)


@router.get("/runs/{run_id}", response_model=PipelineResponse)
async def get_run(run_id: str) -> PipelineResponse:
    try:
        return PipelineResponse(run=run_storage.load(run_id))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Run not found") from exc


@router.post("/runs/{run_id}/apply", response_model=ApplyChangesResponse)
async def apply_run_changes(run_id: str) -> ApplyChangesResponse:
    try:
        run = run_storage.load(run_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Run not found") from exc

    repo_path = Path(run.request.repo_path or settings.target_repo_path)
    applied_files = code_workspace_service.apply(repo_path, run.code_changes)
    return ApplyChangesResponse(
        run_id=run_id,
        applied_files=applied_files,
        target_repo_path=str(repo_path.resolve()),
    )


@router.get("/forge/schema", response_model=AirtableSchemaResponse)
async def get_forge_schema() -> AirtableSchemaResponse:
    return forge_airtable_schema


@router.post("/forge/briefs", response_model=ForgeBriefBundleResponse)
async def create_forge_brief(
    title: str = Form(...),
    product_area: str = Form(...),
    description_text: str = Form(""),
    repo_path: str | None = Form(None),
    requester_name: str | None = Form(None),
    files: list[UploadFile] = File(default_factory=list),
) -> ForgeBriefBundleResponse:
    request = ForgeBriefCreateRequest(
        title=title,
        product_area=product_area,
        description_text=description_text,
        repo_path=repo_path,
        requester_name=requester_name,
    )
    sources = [await ingestion_service.persist_upload(upload) for upload in files]
    brief = await forge_workflow_service.create_brief(request, sources)
    return ForgeBriefBundleResponse(brief=brief, tasks=[], fidelity_goals=[])


@router.get("/forge/briefs/{brief_id}", response_model=ForgeBriefBundleResponse)
async def get_forge_brief(brief_id: str) -> ForgeBriefBundleResponse:
    try:
        brief, tasks, goals = forge_workflow_service.get_bundle(brief_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Brief not found") from exc
    return ForgeBriefBundleResponse(brief=brief, tasks=tasks, fidelity_goals=goals)


@router.post("/forge/briefs/{brief_id}/approve", response_model=ForgeBriefBundleResponse)
async def approve_forge_brief(
    brief_id: str,
    approval: ForgeApproveBriefRequest = Body(...),
) -> ForgeBriefBundleResponse:
    try:
        brief = await forge_workflow_service.approve_brief(brief_id, approval)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Brief not found") from exc
    return ForgeBriefBundleResponse(brief=brief, tasks=[], fidelity_goals=[])


@router.post("/forge/briefs/{brief_id}/tasks", response_model=ForgeBriefBundleResponse)
async def generate_forge_tasks(brief_id: str) -> ForgeBriefBundleResponse:
    try:
        brief, tasks, goals = await forge_workflow_service.generate_tasks(brief_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Brief not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return ForgeBriefBundleResponse(brief=brief, tasks=tasks, fidelity_goals=goals)


@router.post("/forge/briefs/{brief_id}/plan", response_model=ForgeBriefBundleResponse)
async def sync_jira_and_generate_plans(brief_id: str) -> ForgeBriefBundleResponse:
    try:
        brief, tasks, goals = await forge_workflow_service.sync_jira_and_generate_plans(brief_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Brief not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return ForgeBriefBundleResponse(brief=brief, tasks=tasks, fidelity_goals=goals)


@router.post("/forge/tasks/{task_id}/review", response_model=ForgeBriefBundleResponse)
async def update_forge_task_plan(
    task_id: str,
    payload: ForgeTaskPlanUpdateRequest = Body(...),
) -> ForgeBriefBundleResponse:
    try:
        brief, tasks, goals = await forge_workflow_service.update_task_plan(task_id, payload)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Task not found") from exc
    return ForgeBriefBundleResponse(brief=brief, tasks=tasks, fidelity_goals=goals)


@router.post("/forge/briefs/{brief_id}/codegen", response_model=ForgeBriefBundleResponse)
async def generate_forge_code(brief_id: str) -> ForgeBriefBundleResponse:
    try:
        brief, tasks, goals = await forge_workflow_service.generate_code(brief_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Brief not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return ForgeBriefBundleResponse(brief=brief, tasks=tasks, fidelity_goals=goals)


@router.post("/forge/briefs/{brief_id}/qa", response_model=ForgeBriefBundleResponse)
async def run_forge_qa(brief_id: str) -> ForgeBriefBundleResponse:
    try:
        brief, tasks, goals = await forge_workflow_service.run_qa(brief_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Brief not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return ForgeBriefBundleResponse(brief=brief, tasks=tasks, fidelity_goals=goals)
