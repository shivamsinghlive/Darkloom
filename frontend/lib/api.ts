import { AirtableSchema, ForgeBundle } from "@/lib/types";

const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000/api";

async function unwrap<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.detail ?? fallbackMessage);
  }
  return response.json() as Promise<T>;
}

export async function getForgeSchema(): Promise<AirtableSchema> {
  const response = await fetch(`${apiBase}/forge/schema`);
  return unwrap<AirtableSchema>(response, "Failed to load Forge schema");
}

export async function createForgeBrief(formData: FormData): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/briefs`, {
    method: "POST",
    body: formData
  });
  return unwrap<ForgeBundle>(response, "Failed to create Forge brief");
}

export async function getForgeBrief(briefId: string): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/briefs/${briefId}`);
  return unwrap<ForgeBundle>(response, "Failed to load Forge brief");
}

export async function approveForgeBrief(
  briefId: string,
  reviewerName: string,
  answers: Array<{ question: string; answer: string }>
): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/briefs/${briefId}/approve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      reviewer_name: reviewerName,
      answers
    })
  });
  return unwrap<ForgeBundle>(response, "Failed to approve Forge brief");
}

export async function generateForgeTasks(briefId: string): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/briefs/${briefId}/tasks`, {
    method: "POST"
  });
  return unwrap<ForgeBundle>(response, "Failed to generate Forge tasks");
}

export async function generateForgePlans(briefId: string): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/briefs/${briefId}/plan`, {
    method: "POST"
  });
  return unwrap<ForgeBundle>(response, "Failed to generate Jira tickets and plans");
}

export async function reviewForgeTaskPlan(taskId: string, implementationPlan: string): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/tasks/${taskId}/review`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      implementation_plan: implementationPlan
    })
  });
  return unwrap<ForgeBundle>(response, "Failed to save reviewed implementation plan");
}

export async function generateForgeCode(briefId: string): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/briefs/${briefId}/codegen`, {
    method: "POST"
  });
  return unwrap<ForgeBundle>(response, "Failed to generate code");
}

export async function runForgeQa(briefId: string): Promise<ForgeBundle> {
  const response = await fetch(`${apiBase}/forge/briefs/${briefId}/qa`, {
    method: "POST"
  });
  return unwrap<ForgeBundle>(response, "Failed to run QA validation");
}
