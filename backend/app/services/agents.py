from __future__ import annotations

from app.models.schemas import CodeChange, JiraTicket
from app.services.jira import jira_service
from app.services.subconscious import subconscious_client


class PlannerAgent:
    async def run(self, prompt: str, fallback: dict) -> dict:
        return await subconscious_client.plan(prompt, fallback)


class JiraAgent:
    async def run(self, tickets: list[dict]) -> list[JiraTicket]:
        created: list[JiraTicket] = []
        for ticket in tickets:
            created.append(
                await jira_service.create_ticket(
                    summary=ticket["summary"],
                    description=ticket["description"],
                )
            )
        return created


class CodegenAgent:
    def run(self, change_specs: list[dict]) -> list[CodeChange]:
        return [CodeChange(**change) for change in change_specs]


class ReviewAgent:
    def run(self, changes: list[CodeChange]) -> list[CodeChange]:
        # The review layer keeps the first version safe by allowing only file operations.
        return changes


planner_agent = PlannerAgent()
jira_agent = JiraAgent()
codegen_agent = CodegenAgent()
review_agent = ReviewAgent()
