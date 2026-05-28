from __future__ import annotations

from pathlib import Path

from app.models.schemas import CodeChange


class CodeWorkspaceService:
    def apply(self, repo_path: Path, changes: list[CodeChange]) -> list[str]:
        repo_path.mkdir(parents=True, exist_ok=True)
        backup_root = repo_path / ".product-intake-backups"
        applied: list[str] = []
        for change in changes:
            target = (repo_path / change.path).resolve()
            if repo_path.resolve() not in target.parents and target != repo_path.resolve():
                raise ValueError(f"Refusing to write outside repo path: {change.path}")
            target.parent.mkdir(parents=True, exist_ok=True)
            self._backup_existing_file(repo_path, backup_root, target)
            if change.action in {"create", "update"}:
                target.write_text(change.content, encoding="utf-8")
            elif change.action == "append":
                prefix = target.read_text(encoding="utf-8") if target.exists() else ""
                target.write_text(prefix + change.content, encoding="utf-8")
            applied.append(str(target))
        return applied

    def _backup_existing_file(self, repo_path: Path, backup_root: Path, target: Path) -> None:
        if not target.exists() or not target.is_file():
            return
        backup_path = backup_root / target.relative_to(repo_path.resolve())
        backup_path.parent.mkdir(parents=True, exist_ok=True)
        backup_path.write_text(target.read_text(encoding="utf-8"), encoding="utf-8")


code_workspace_service = CodeWorkspaceService()
