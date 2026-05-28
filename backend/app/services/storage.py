from __future__ import annotations

import json
from datetime import datetime, UTC
from pathlib import Path

from app.core.config import settings
from app.models.schemas import RunResult


class RunStorage:
    def __init__(self, base_dir: Path) -> None:
        self.base_dir = base_dir
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def path_for(self, run_id: str) -> Path:
        return self.base_dir / f"{run_id}.json"

    def save(self, run: RunResult) -> None:
        run.updated_at = datetime.now(UTC)
        self.path_for(run.run_id).write_text(
            json.dumps(run.model_dump(mode="json"), indent=2),
            encoding="utf-8",
        )

    def load(self, run_id: str) -> RunResult:
        raw = self.path_for(run_id).read_text(encoding="utf-8")
        return RunResult.model_validate_json(raw)


run_storage = RunStorage(settings.storage_dir / "runs")
