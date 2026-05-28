# Product Intake Agent

This repo contains a working MVP for a multimodal product intake tool built with FastAPI and Next.js. It accepts text, PDF, image, and audio inputs, turns them into a normalized engineering brief, creates Jira tickets, and prepares code changes that can be applied into a target repository.

## Architecture

- `backend/`: FastAPI API for uploads, agent orchestration, Jira issue creation, and safe file writes.
- `frontend/`: Next.js dashboard for product intake, agent-stage visibility, Jira output, and code-change previews.
- Multi-agent flow:
  - Planner agent: normalizes product intent and turns mixed inputs into structured delivery output.
  - Jira agent: creates tickets from that normalized brief.
  - Codegen agent: prepares concrete repository file operations.
  - Reviewer agent: validates that writes stay inside the configured target repo.

## Backend Setup

1. Create a virtual environment and install dependencies.
2. Copy [backend/.env.example](/Users/shivam/Documents/hackathon-airtable/backend/.env.example) to `backend/.env`.
3. Run:

```bash
cd backend
uvicorn app.main:app --reload --port 8000
```

## Frontend Setup

1. Copy [frontend/.env.local.example](/Users/shivam/Documents/hackathon-airtable/frontend/.env.local.example) to `frontend/.env.local`.
2. Install dependencies and run:

```bash
cd frontend
npm install
npm run dev
```

## API Flow

- `POST /api/runs`: multipart form request with `title`, `product_area`, `description_text`, optional `repo_path`, and optional `files`.
- `GET /api/runs/{run_id}`: fetch a run result.
- `POST /api/runs/{run_id}/apply`: apply generated file changes to the configured target repo.

## Subconscious Integration

The backend uses the Subconscious API in an env-driven way. If `SUBCONSCIOUS_API_KEY` is not set, it falls back to deterministic mock planning so the rest of the product still works locally.

References:

- [Subconscious Platform overview](https://docs.subconscious.dev/overview)
- [Subconscious chat completions endpoint](https://docs.subconscious.dev/api-reference/endpoint/post)

## Jira Integration

If Jira credentials are not configured, the app simulates issue creation and still returns ticket-like objects so the full UI can be tested. When ready, set:

- `JIRA_BASE_URL`
- `JIRA_EMAIL`
- `JIRA_API_TOKEN`
- `JIRA_PROJECT_KEY`
- `JIRA_ISSUE_TYPE`

## Notes

- PDF text extraction is implemented with `pypdf`.
- Image and audio uploads are persisted and summarized for a multimodal planner; you can later swap in OCR and speech-to-text tools or enrich the Subconscious prompt with actual binary handling.
- Code changes are represented as reviewed file operations instead of arbitrary shell execution, which keeps the first version much safer.
