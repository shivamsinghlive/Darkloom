from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Product Intake Agent"
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3030",
        "http://127.0.0.1:3030",
    ]
    storage_dir: Path = Field(default=Path("./data"))
    upload_dir: Path = Field(default=Path("./data/uploads"))
    target_repo_path: Path = Field(default=Path("../target-repo"))
    subconscious_api_key: str | None = None
    subconscious_base_url: str = "https://api.subconscious.dev/v1"
    subconscious_engine: str = "tim-gpt"
    airtable_api_token: str | None = None
    airtable_base_id: str | None = None
    airtable_base_url: str = "https://api.airtable.com/v0"
    airtable_briefs_table: str = "Briefs"
    airtable_tasks_table: str = "Tasks"
    airtable_fidelity_goals_table: str = "Fidelity Goals"
    jira_base_url: str | None = None
    jira_email: str | None = None
    jira_api_token: str | None = None
    jira_project_key: str = "PROD"
    jira_issue_type: str = "Task"


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    return settings


settings = get_settings()
