from __future__ import annotations

import json
from pathlib import Path


class RepoContextService:
    def summarize(self, repo_path: Path) -> str:
        repo_path = repo_path.expanduser()
        if not repo_path.exists():
            return f"Target repo path does not exist yet: {repo_path}"

        files = self._interesting_files(repo_path)
        lines = [f"Repo root: {repo_path.resolve()}"]
        if not files:
            lines.append("No recognizable project files found. Treat this as a greenfield repo.")
            return "\n".join(lines)

        lines.append("Relevant files:")
        for path in files:
            relative = path.relative_to(repo_path)
            lines.append(f"- {relative}")
            content = self._read_compact(path)
            if content:
                lines.append(content)
        return "\n".join(lines)

    def _interesting_files(self, repo_path: Path) -> list[Path]:
        candidates = [
            "package.json",
            "tsconfig.json",
            "next.config.mjs",
            "next.config.js",
            "pyproject.toml",
            "requirements.txt",
            "README.md",
            "app/page.tsx",
            "app/layout.tsx",
            "src/app/page.tsx",
            "src/app/layout.tsx",
            "pages/index.tsx",
            "pages/index.js",
            "src/main.py",
            "main.py",
            "app/main.py",
        ]
        files: list[Path] = []
        for candidate in candidates:
            path = repo_path / candidate
            if path.exists() and path.is_file():
                files.append(path)
        return files[:10]

    def _read_compact(self, path: Path) -> str:
        suffix = path.suffix.lower()
        raw = path.read_text(encoding="utf-8", errors="ignore")
        if suffix == ".json":
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                return self._snippet(raw)
            important = {
                key: parsed.get(key)
                for key in ["name", "scripts", "dependencies", "devDependencies"]
                if isinstance(parsed, dict) and key in parsed
            }
            return json.dumps(important, indent=2)[:2000]
        return self._snippet(raw)

    def _snippet(self, raw: str, max_chars: int = 2000) -> str:
        return raw[:max_chars].strip()


repo_context_service = RepoContextService()
