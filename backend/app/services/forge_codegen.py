from __future__ import annotations

import json
from pathlib import Path

from app.models.schemas import CodeChange, ForgeBriefRecord, ForgeTaskRecord
from app.services.repo_context import repo_context_service
from app.services.subconscious import subconscious_client


class ForgeCodegenService:
    async def generate_for_tasks(
        self,
        brief: ForgeBriefRecord,
        tasks: list[ForgeTaskRecord],
        repo_path: Path,
    ) -> dict[str, list[CodeChange]]:
        repo_context = repo_context_service.summarize(repo_path)
        if self._is_greenfield(repo_context):
            return self._greenfield_changes(brief, tasks)

        result = await subconscious_client.json_task(
            (
                "You are a repo-aware code generation agent. Return valid JSON with key task_changes. "
                "task_changes must be an array of objects with keys: task_title and code_changes. "
                "Each code_changes entry must contain path, action, summary, content. "
                "Allowed actions are create, update, append."
            ),
            self._existing_repo_prompt(brief, tasks, repo_path, repo_context),
            {"task_changes": self._existing_repo_fallback(tasks)},
        )
        return {
            item["task_title"]: [CodeChange(**change) for change in item["code_changes"]]
            for item in result["task_changes"]
        }

    def _is_greenfield(self, repo_context: str) -> bool:
        return "does not exist yet" in repo_context or "No recognizable project files found" in repo_context

    def _greenfield_changes(
        self,
        brief: ForgeBriefRecord,
        tasks: list[ForgeTaskRecord],
    ) -> dict[str, list[CodeChange]]:
        task_changes: dict[str, list[CodeChange]] = {}
        shared_backend = [
            CodeChange(
                path="backend/requirements.txt",
                action="create",
                summary="Add Python backend dependencies",
                content="fastapi==0.136.3\nuvicorn[standard]==0.48.0\n",
            ),
            CodeChange(
                path="backend/app/__init__.py",
                action="create",
                summary="Initialize backend app package",
                content="",
            ),
            CodeChange(
                path="backend/app/main.py",
                action="create",
                summary="Create FastAPI entrypoint",
                content=(
                    "from fastapi import FastAPI\n\n"
                    "app = FastAPI(title=\"Darkloom Generated Service\")\n\n"
                    "@app.get(\"/health\")\n"
                    "async def health() -> dict[str, str]:\n"
                    "    return {\"status\": \"ok\"}\n"
                ),
            ),
        ]
        shared_frontend = [
            CodeChange(
                path="frontend/package.json",
                action="create",
                summary="Create Next.js TypeScript package manifest",
                content=json.dumps(
                    {
                        "name": "darkloom-generated-ui",
                        "private": True,
                        "scripts": {"dev": "next dev", "build": "next build", "start": "next start"},
                        "dependencies": {"next": "^14.2.35", "react": "^18.3.1", "react-dom": "^18.3.1"},
                        "devDependencies": {"typescript": "^5.6.3", "@types/react": "^18.3.0", "@types/node": "^22.8.1"},
                    },
                    indent=2,
                ) + "\n",
            ),
            CodeChange(
                path="frontend/tsconfig.json",
                action="create",
                summary="Create frontend TypeScript configuration",
                content=json.dumps(
                    {
                        "compilerOptions": {
                            "target": "ES2017",
                            "lib": ["dom", "dom.iterable", "esnext"],
                            "allowJs": False,
                            "skipLibCheck": True,
                            "strict": True,
                            "noEmit": True,
                            "esModuleInterop": True,
                            "module": "esnext",
                            "moduleResolution": "bundler",
                            "resolveJsonModule": True,
                            "isolatedModules": True,
                            "jsx": "preserve",
                            "incremental": True,
                            "plugins": [{"name": "next"}],
                        },
                        "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
                        "exclude": ["node_modules"],
                    },
                    indent=2,
                ) + "\n",
            ),
            CodeChange(
                path="frontend/next-env.d.ts",
                action="create",
                summary="Create Next.js TypeScript environment declarations",
                content=(
                    "/// <reference types=\"next\" />\n"
                    "/// <reference types=\"next/image-types/global\" />\n\n"
                    "// This file is generated by Next.js and should not be edited.\n"
                ),
            ),
            CodeChange(
                path="frontend/next.config.mjs",
                action="create",
                summary="Create minimal Next.js config",
                content="/** @type {import('next').NextConfig} */\nconst nextConfig = {};\n\nexport default nextConfig;\n",
            ),
            CodeChange(
                path="frontend/app/layout.tsx",
                action="create",
                summary="Create required Next.js root layout",
                content=(
                    "import type { ReactNode } from \"react\";\n\n"
                    "export default function RootLayout({ children }: { children: ReactNode }) {\n"
                    "  return (\n"
                    "    <html lang=\"en\">\n"
                    "      <body>{children}</body>\n"
                    "    </html>\n"
                    "  );\n"
                    "}\n"
                ),
            ),
            CodeChange(
                path="frontend/app/page.tsx",
                action="create",
                summary="Create initial generated landing page",
                content=(
                    "export default function Page() {\n"
                    "  return (\n"
                    "    <main style={{ padding: 32, fontFamily: 'monospace' }}>\n"
                    f"      <h1>{brief.title}</h1>\n"
                    f"      <p>{brief.structured_brief}</p>\n"
                    "    </main>\n"
                    "  );\n"
                    "}\n"
                ),
            ),
        ]
        shared_docs = [
            CodeChange(
                path="README.md",
                action="create",
                summary="Create generated project README",
                content=(
                    f"# {brief.title}\n\n"
                    f"{brief.structured_brief}\n\n"
                    "## Generated Tasks\n\n"
                    + "\n".join(f"- {task.title}: {task.summary}" for task in tasks)
                    + "\n"
                ),
            )
        ]

        for index, task in enumerate(tasks):
            changes: list[CodeChange] = []
            if index == 0:
                changes.extend(shared_backend)
            elif index == 1:
                changes.extend(shared_frontend)
            else:
                changes.extend(shared_docs)
            task_changes[task.title] = changes
        return task_changes

    def _existing_repo_prompt(
        self,
        brief: ForgeBriefRecord,
        tasks: list[ForgeTaskRecord],
        repo_path: Path,
        repo_context: str,
    ) -> str:
        tasks_block = "\n\n".join(
            f"Task: {task.title}\nSummary: {task.summary}\nPlan:\n{task.implementation_plan}"
            for task in tasks
        )
        return (
            f"Repo Path: {repo_path}\n"
            f"Brief:\n{brief.structured_brief}\n\n"
            f"Risks: {', '.join(brief.risks)}\n"
            f"Dependencies: {', '.join(brief.dependencies)}\n\n"
            f"Repository Context:\n{repo_context}\n\n"
            f"Approved Tasks:\n{tasks_block}\n"
        )

    def _existing_repo_fallback(self, tasks: list[ForgeTaskRecord]) -> list[dict]:
        return [
            {
                "task_title": task.title,
                "code_changes": [
                    {
                        "path": "FORGE_EXECUTION_NOTES.md",
                        "action": "append",
                        "summary": "Append generated execution notes for an existing repo",
                        "content": (
                            f"\n## {task.title}\n\n"
                            f"{task.summary}\n\n"
                            f"Implementation Plan:\n{task.implementation_plan}\n"
                        ),
                    }
                ],
            }
            for task in tasks
        ]


forge_codegen_service = ForgeCodegenService()
