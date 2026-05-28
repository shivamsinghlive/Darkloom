from __future__ import annotations

import base64

import httpx

from app.core.config import settings
from app.models.schemas import JiraTicket


class JiraService:
    async def create_ticket(self, summary: str, description: str) -> JiraTicket:
        if not all([settings.jira_base_url, settings.jira_email, settings.jira_api_token]):
            key = f"SIM-{abs(hash(summary)) % 10000:04d}"
            return JiraTicket(
                key=key,
                summary=summary,
                description=description,
                url=None,
                status="simulated",
            )

        auth = base64.b64encode(
            f"{settings.jira_email}:{settings.jira_api_token}".encode("utf-8")
        ).decode("utf-8")
        headers = {
            "Authorization": f"Basic {auth}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        payload = {
            "fields": {
                "project": {"key": settings.jira_project_key},
                "summary": summary,
                "description": self._adf_description(description),
                "issuetype": {"name": settings.jira_issue_type},
            }
        }
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                f"{settings.jira_base_url}/rest/api/3/issue",
                headers=headers,
                json=payload,
            )
            response.raise_for_status()
            data = response.json()

        issue_url = f"{settings.jira_base_url}/browse/{data['key']}"
        return JiraTicket(
            key=data["key"],
            summary=summary,
            description=description,
            url=issue_url,
            status="created",
        )

    def _adf_description(self, description: str) -> dict:
        paragraphs = []
        for block in [item.strip() for item in description.split("\n\n") if item.strip()]:
            paragraphs.append(
                {
                    "type": "paragraph",
                    "content": [
                        {
                            "type": "text",
                            "text": block,
                        }
                    ],
                }
            )
        if not paragraphs:
            paragraphs = [
                {
                    "type": "paragraph",
                    "content": [{"type": "text", "text": "No description provided."}],
                }
            ]
        return {
            "type": "doc",
            "version": 1,
            "content": paragraphs,
        }


jira_service = JiraService()
