from __future__ import annotations

from app.models.schemas import AirtableFieldSchema, AirtableSchemaResponse, AirtableTableSchema


forge_airtable_schema = AirtableSchemaResponse(
    workspace_name="Forge",
    tables=[
        AirtableTableSchema(
            name="Briefs",
            description="System-of-record table for multimodal project briefs and approvals.",
            fields=[
                AirtableFieldSchema(name="Title", type="singleLineText", description="Primary brief title."),
                AirtableFieldSchema(name="Product Area", type="singleLineText", description="Owning product or platform area."),
                AirtableFieldSchema(name="Requester", type="singleLineText", description="PM, founder, or team member who created the brief."),
                AirtableFieldSchema(name="Status", type="singleSelect", description="Current execution state of the brief."),
                AirtableFieldSchema(name="Raw Request Text", type="longText", description="Original normalized request content."),
                AirtableFieldSchema(name="Structured Brief", type="longText", description="Agent-produced clean execution brief."),
                AirtableFieldSchema(name="Open Questions", type="longText", description="Questions to resolve before execution."),
                AirtableFieldSchema(name="Strategy Summary", type="longText", description="Strategic framing, goals, and sequencing notes."),
                AirtableFieldSchema(name="Risks", type="multipleSelects", description="Known risks extracted during strategy analysis."),
                AirtableFieldSchema(name="Stakeholders", type="multipleSelects", description="Stakeholders that should be informed or involved."),
                AirtableFieldSchema(name="Dependencies", type="multipleSelects", description="Cross-team or technical dependencies."),
                AirtableFieldSchema(name="Tasks", type="link", description="Linked task records generated for the brief.", linked_table="Tasks"),
                AirtableFieldSchema(name="Fidelity Goals", type="link", description="Linked fidelity goal records.", linked_table="Fidelity Goals"),
            ],
        ),
        AirtableTableSchema(
            name="Tasks",
            description="Execution-ready work items derived from approved briefs.",
            fields=[
                AirtableFieldSchema(name="Task Name", type="singleLineText", description="Primary task title."),
                AirtableFieldSchema(name="Brief", type="link", description="Parent brief record.", linked_table="Briefs"),
                AirtableFieldSchema(name="Summary", type="longText", description="Human-readable implementation task summary."),
                AirtableFieldSchema(name="Acceptance Criteria", type="longText", description="Completion criteria for the task."),
                AirtableFieldSchema(name="Implementation Plan", type="longText", description="Detailed plan to be approved before code generation."),
                AirtableFieldSchema(name="Status", type="singleSelect", description="Current delivery state."),
                AirtableFieldSchema(name="Jira Ticket Key", type="singleLineText", description="Linked Jira issue identifier."),
                AirtableFieldSchema(name="Jira URL", type="url", description="URL to the created Jira issue."),
                AirtableFieldSchema(name="Fidelity Goals", type="link", description="Goal coverage links.", linked_table="Fidelity Goals"),
                AirtableFieldSchema(name="Test Status", type="singleSelect", description="Pass/fail state from automated testing."),
            ],
        ),
        AirtableTableSchema(
            name="Fidelity Goals",
            description="Coverage and alignment table mapping original goals to generated tasks.",
            fields=[
                AirtableFieldSchema(name="Goal Statement", type="singleLineText", description="Goal derived from the original brief."),
                AirtableFieldSchema(name="Brief", type="link", description="Parent brief record.", linked_table="Briefs"),
                AirtableFieldSchema(name="Coverage Score", type="number", description="How well linked tasks satisfy the goal."),
                AirtableFieldSchema(name="Gap Notes", type="longText", description="What is still missing or unclear."),
                AirtableFieldSchema(name="Tasks", type="link", description="Tasks contributing to this goal.", linked_table="Tasks"),
            ],
        ),
    ],
)
