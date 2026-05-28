from __future__ import annotations

import mimetypes
from pathlib import Path
from uuid import uuid4

from fastapi import UploadFile
from pypdf import PdfReader

from app.core.config import settings
from app.models.schemas import IntakeSource


class IngestionService:
    async def persist_upload(self, upload: UploadFile) -> IntakeSource:
        suffix = Path(upload.filename or "upload").suffix
        filename = f"{uuid4().hex}{suffix}"
        destination = settings.upload_dir / filename
        data = await upload.read()
        destination.write_bytes(data)
        mime_type = upload.content_type or mimetypes.guess_type(upload.filename or "")[0]
        kind = self.detect_kind(mime_type, destination.suffix)
        extracted_text = self.extract_text(kind, destination)
        return IntakeSource(
            kind=kind,
            name=upload.filename or filename,
            mime_type=mime_type,
            extracted_text=extracted_text,
            storage_path=str(destination.resolve()),
        )

    def detect_kind(self, mime_type: str | None, suffix: str) -> str:
        mime_type = mime_type or ""
        suffix = suffix.lower()
        if mime_type.startswith("image/") or suffix in {".png", ".jpg", ".jpeg", ".webp"}:
            return "image"
        if mime_type.startswith("audio/") or suffix in {".wav", ".mp3", ".m4a"}:
            return "audio"
        if mime_type == "application/pdf" or suffix == ".pdf":
            return "pdf"
        if mime_type.startswith("text/") or suffix in {".md", ".txt"}:
            return "text"
        return "unknown"

    def extract_text(self, kind: str, path: Path) -> str:
        if kind == "pdf":
            reader = PdfReader(str(path))
            return "\n".join(page.extract_text() or "" for page in reader.pages).strip()
        if kind == "text":
            return path.read_text(encoding="utf-8", errors="ignore")
        if kind == "image":
            return (
                f"Image attachment available at {path.name}. "
                "Send this file to the multimodal planner for OCR and UI interpretation."
            )
        if kind == "audio":
            return (
                f"Audio attachment available at {path.name}. "
                "Send this file to the speech-to-text or multimodal planner for transcription."
            )
        return f"Binary attachment stored at {path.name}."


ingestion_service = IngestionService()
