from __future__ import annotations

import json
import re

import httpx

from app.core.config import settings


class SubconsciousClient:
    async def json_task(
        self,
        system_prompt: str,
        user_prompt: str,
        fallback: dict,
        *,
        max_tokens: int = 4000,
    ) -> dict:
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
            "max_tokens": max_tokens,
        }
        try:
            async with httpx.AsyncClient(timeout=120) as client:
                response = await client.post(
                    f"{settings.subconscious_base_url}/chat/completions",
                    headers=headers,
                    json=payload,
                )
                response.raise_for_status()
                body = response.json()
        except Exception:
            # Network / auth / server error → graceful fallback, demo still works.
            return fallback

        content = body.get("choices", [{}])[0].get("message", {}).get("content", "") or ""
        parsed = self._extract_json(content)
        if parsed is None:
            return fallback
        # Merge with fallback so any missing keys get sensible defaults.
        merged = {**fallback, **parsed}
        return merged

    # ----- helpers ---------------------------------------------------------

    @staticmethod
    def _strip_reasoning(text: str) -> str:
        """Remove the TIM model's chain-of-thought preamble.

        TIM ("Thinking In Markdown") emits either ``<think>...</think>`` or a
        natural-language ``Thinking Process:`` block before the actual answer.
        Strip everything before the last ``</think>`` if present.
        """
        idx = text.rfind("</think>")
        if idx >= 0:
            return text[idx + len("</think>"):].strip()
        return text.strip()

    @classmethod
    def _extract_json(cls, content: str) -> dict | None:
        """Extract a JSON object from raw model output, tolerating preamble.

        Tries, in order:
          1. Strip reasoning + json.loads
          2. Strip ```json fences and parse
          3. Find the first { ... } that parses as valid JSON
        Returns None if nothing parses.
        """
        cleaned = cls._strip_reasoning(content)

        # 1. Direct parse.
        try:
            return json.loads(cleaned)
        except json.JSONDecodeError:
            pass

        # 2. Strip code fences.
        fenced = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        fenced = re.sub(r"\s*```\s*$", "", fenced)
        try:
            return json.loads(fenced)
        except json.JSONDecodeError:
            pass

        # 3. Find first balanced { ... } substring.
        start = cleaned.find("{")
        while start >= 0:
            depth = 0
            for i, ch in enumerate(cleaned[start:], start=start):
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        candidate = cleaned[start : i + 1]
                        try:
                            return json.loads(candidate)
                        except json.JSONDecodeError:
                            break
            start = cleaned.find("{", start + 1)

        return None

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
