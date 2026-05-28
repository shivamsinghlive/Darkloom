from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

from app.core.config import settings
from app.models.schemas import ForgeBriefRecord, ForgeFidelityGoalRecord, ForgeTaskRecord


class JsonRecordStore:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)

    def _path_for(self, record_id: str) -> Path:
        return self.root / f"{record_id}.json"

    def _save_payload(self, record_id: str, payload: dict) -> None:
        self._path_for(record_id).write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def _load_payload(self, record_id: str) -> str:
        return self._path_for(record_id).read_text(encoding="utf-8")


class BriefStore(JsonRecordStore):
    def save(self, record: ForgeBriefRecord) -> None:
        record.updated_at = datetime.now(UTC)
        self._save_payload(record.brief_id, record.model_dump(mode="json"))

    def load(self, record_id: str) -> ForgeBriefRecord:
        return ForgeBriefRecord.model_validate_json(self._load_payload(record_id))


class TaskStore(JsonRecordStore):
    def save(self, record: ForgeTaskRecord) -> None:
        record.updated_at = datetime.now(UTC)
        self._save_payload(record.task_id, record.model_dump(mode="json"))

    def load(self, record_id: str) -> ForgeTaskRecord:
        return ForgeTaskRecord.model_validate_json(self._load_payload(record_id))

    def find_by_brief_id(self, brief_id: str) -> list[ForgeTaskRecord]:
        records: list[ForgeTaskRecord] = []
        for path in sorted(self.root.glob("*.json")):
            record = ForgeTaskRecord.model_validate_json(path.read_text(encoding="utf-8"))
            if record.brief_id == brief_id:
                records.append(record)
        return records


class GoalStore(JsonRecordStore):
    def save(self, record: ForgeFidelityGoalRecord) -> None:
        record.updated_at = datetime.now(UTC)
        self._save_payload(record.goal_id, record.model_dump(mode="json"))

    def load(self, record_id: str) -> ForgeFidelityGoalRecord:
        return ForgeFidelityGoalRecord.model_validate_json(self._load_payload(record_id))


forge_root = settings.storage_dir / "forge"
brief_store = BriefStore(forge_root / "briefs")
task_store = TaskStore(forge_root / "tasks")
goal_store = GoalStore(forge_root / "fidelity_goals")
