from __future__ import annotations

import json

import httpx

from app.core.config import settings


class SubconsciousClient:
    async def json_task(self, system_prompt: str, user_prompt: str, fallback: dict) -> dict:
        if not settings.subconscious_api_key:
            return fallback

        headers = {
            "Authorization": f"Bearer {settings.subconscious_api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": settings.subconscious_engine,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
        }
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post(
                f"{settings.subconscious_base_url}/chat/completions",
                headers=headers,
                json=payload,
            )
            response.raise_for_status()
            body = response.json()
        content = body["choices"][0]["message"]["content"]
        return json.loads(content)

    async def plan(self, prompt: str, fallback: dict) -> dict:
        return await self.json_task(
            (
                "You are a product delivery orchestrator. Return only valid JSON "
                "with keys: normalized_brief, jira_tickets, code_changes."
            ),
            prompt,
            fallback,
        )


subconscious_client = SubconsciousClient()
