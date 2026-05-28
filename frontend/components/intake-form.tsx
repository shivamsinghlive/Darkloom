"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  approveForgeBrief,
  createForgeBrief,
  generateForgePlans,
  generateForgeTasks,
  getForgeSchema,
  reviewForgeTaskPlan
} from "@/lib/api";
import { AirtableSchema, ForgeBundle } from "@/lib/types";

const inputAccept = ".txt,.md,.pdf,.png,.jpg,.jpeg,.webp,.wav,.mp3,.m4a,.webm";

export function IntakeForm() {
  const [schema, setSchema] = useState<AirtableSchema | null>(null);
  const [bundle, setBundle] = useState<ForgeBundle | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [dictating, setDictating] = useState(false);
  const [dictationAvailable, setDictationAvailable] = useState<boolean | null>(null);
  const [requesterName, setRequesterName] = useState("");
  const [title, setTitle] = useState("");
  const [productArea, setProductArea] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [description, setDescription] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [planEdits, setPlanEdits] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    getForgeSchema()
      .then(setSchema)
      .catch(() => {
        setMessage("Schema preview unavailable. The Forge flow still works.");
      });

    const supported =
      typeof window !== "undefined" &&
      Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    setDictationAvailable(supported);
  }, []);

  const currentStep = useMemo(() => {
    if (!bundle) return "intake";
    if (bundle.brief.status === "awaiting_clarification") return "clarify";
    if (bundle.brief.status === "approved") return "approve";
    if (bundle.brief.status === "tasks_generated") return "tasks";
    if (bundle.brief.status === "plans_ready" || bundle.brief.status === "in_progress") return "plans";
    return "intake";
  }, [bundle]);

  const descriptionValue = interimTranscript
    ? `${description}${description.trim() ? " " : ""}${interimTranscript}`.trim()
    : description;

  async function submitBrief() {
    if (!title.trim() || !productArea.trim()) {
      setMessage("title and product area are required.");
      return;
    }

    const formData = new FormData();
    formData.append("title", title);
    formData.append("product_area", productArea);
    formData.append("description_text", description);
    formData.append("repo_path", repoPath);
    formData.append("requester_name", requesterName);
    const files = fileInputRef.current?.files;
    if (files) {
      Array.from(files).forEach((file) => formData.append("files", file));
    }

    setBusy(true);
    setMessage("");
    try {
      const created = await createForgeBrief(formData);
      setBundle(created);
      const nextAnswers: Record<string, string> = {};
      created.brief.open_questions.forEach((item) => {
        nextAnswers[item.question] = item.answer ?? "";
      });
      setAnswers(nextAnswers);
      setMessage("Forge brief created. Resolve the open questions before task generation.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to create brief");
    } finally {
      setBusy(false);
    }
  }

  async function approveBrief() {
    if (!bundle) return;
    setBusy(true);
    try {
      const approved = await approveForgeBrief(
        bundle.brief.brief_id,
        requesterName,
        bundle.brief.open_questions.map((item) => ({
          question: item.question,
          answer: answers[item.question] ?? ""
        }))
      );
      setBundle(approved);
      setMessage("Brief approved. Forge can now generate linked tasks and fidelity goals.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Approval failed");
    } finally {
      setBusy(false);
    }
  }

  async function generateTasks() {
    if (!bundle) return;
    setBusy(true);
    try {
      const generated = await generateForgeTasks(bundle.brief.brief_id);
      setBundle(generated);
      setMessage("Tasks and fidelity goals generated. Ready for Jira sync and planning stages.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Task generation failed");
    } finally {
      setBusy(false);
    }
  }

  async function generatePlans() {
    if (!bundle) return;
    setBusy(true);
    try {
      const generated = await generateForgePlans(bundle.brief.brief_id);
      setBundle(generated);
      const nextEdits: Record<string, string> = {};
      generated.tasks.forEach((task) => {
        nextEdits[task.task_id] = task.implementation_plan;
      });
      setPlanEdits(nextEdits);
      setMessage("Jira sync completed and implementation plans are ready for review.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Plan generation failed");
    } finally {
      setBusy(false);
    }
  }

  async function savePlanReview(taskId: string) {
    const implementationPlan = planEdits[taskId] ?? "";
    setBusy(true);
    try {
      const updated = await reviewForgeTaskPlan(taskId, implementationPlan);
      setBundle(updated);
      setMessage("Implementation plan saved back into Forge.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to save plan");
    } finally {
      setBusy(false);
    }
  }

  function syncFiles() {
    const files = fileInputRef.current?.files;
    setSelectedFiles(files ? Array.from(files).map((file) => file.name) : []);
  }

  function stopDictation() {
    recognitionRef.current?.stop();
    setDictating(false);
    setInterimTranscript("");
    setMessage("Dictation stopped.");
  }

  async function toggleDictation() {
    if (dictating) {
      stopDictation();
      return;
    }

    const SpeechRecognitionCtor =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognitionCtor) {
      setDictationAvailable(false);
      setMessage("Live dictation is not supported in this browser. Use Chrome or Edge on localhost for the typed-live experience.");
      return;
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMessage("Microphone access is unavailable in this browser.");
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());

      const recognition = new SpeechRecognitionCtor();
      recognition.lang = "en-US";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => {
        setDictating(true);
        setMessage("Dictation started. Speak now and Forge will type into the description field.");
      };
      recognition.onresult = (event: any) => {
        let finalChunk = "";
        let interimChunk = "";
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const transcript = event.results[index][0].transcript;
          if (event.results[index].isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }
        if (finalChunk) {
          setDescription((current) => `${current}${current.trim() ? " " : ""}${finalChunk.trim()}`.trim());
        }
        setInterimTranscript(interimChunk.trim());
      };
      recognition.onend = () => {
        setDictating(false);
        setInterimTranscript("");
      };
      recognition.onerror = (event: any) => {
        const reason = event?.error ? ` (${event.error})` : "";
        setDictating(false);
        setInterimTranscript("");
        setMessage(`Dictation stopped unexpectedly${reason}.`);
      };
      recognitionRef.current = recognition;
      recognition.start();
    } catch (error) {
      setDictating(false);
      setInterimTranscript("");
      setMessage(error instanceof Error ? `Unable to start dictation: ${error.message}` : "Unable to start dictation.");
    }
  }

  return (
    <div className="shell">
      <section className="terminal-frame">
        <div className="terminal-topbar">
          <div className="traffic-lights">
            <span className="light light-red" />
            <span className="light light-amber" />
            <span className="light light-green" />
          </div>
          <div className="terminal-title">forge :: airtable-native execution console</div>
        </div>

        <section className="hero">
          <div className="eyebrow-row">
            <p className="eyebrow">$ forge.run --workflow brief_to_tasks</p>
            <span className={`signal ${busy ? "signal-busy" : "signal-ready"}`}>
              {busy ? "agent pipeline active" : "waiting for operator input"}
            </span>
          </div>
          <h1>From multimodal brief to approved tasks and fidelity goals.</h1>
          <p className="lede">
            Forge stores project intent as relational data in Airtable, pauses for human clarification,
            then generates linked execution records for the downstream Jira, planning, code, and QA agents.
          </p>
        </section>

        <div className="workspace">
          <section className="panel panel-form">
            <div className="panel-header">
              <span>workflow_state</span>
              <span>{currentStep}</span>
            </div>

            <div className="stage-tracker">
              {["intake", "clarify", "approve", "tasks", "plans"].map((step, index) => (
                <div key={step} className={`tracker-node ${currentStep === step ? "tracker-node-active" : ""}`}>
                  <span>[{index + 1}]</span>
                  <span>{step}</span>
                </div>
              ))}
            </div>

            {!bundle ? (
              <div className="form">
                <div className="stage-block">
                  <div className="prompt-line">$ prompt --field requester_name</div>
                  <label>
                    <span className="label-prefix">&gt; requester_name</span>
                    <input onChange={(event) => setRequesterName(event.target.value)} value={requesterName} />
                  </label>
                </div>

                <div className="stage-block">
                  <div className="prompt-line">$ prompt --field title</div>
                  <label>
                    <span className="label-prefix">&gt; title</span>
                    <input onChange={(event) => setTitle(event.target.value)} value={title} />
                  </label>
                </div>

                <div className="stage-block">
                  <div className="prompt-line">$ prompt --field product_area</div>
                  <label>
                    <span className="label-prefix">&gt; product_area</span>
                    <input onChange={(event) => setProductArea(event.target.value)} value={productArea} />
                  </label>
                </div>

                <div className="stage-block">
                  <div className="prompt-line">$ prompt --field target_repo_path</div>
                  <label>
                    <span className="label-prefix">&gt; target_repo_path</span>
                    <input onChange={(event) => setRepoPath(event.target.value)} value={repoPath} />
                  </label>
                </div>

                <div className="stage-block">
                  <div className="prompt-line">$ prompt --field brief_description</div>
                  <label>
                    <span className="label-prefix">&gt; description</span>
                    <textarea onChange={(event) => setDescription(event.target.value)} rows={12} value={descriptionValue} />
                  </label>
                  <div className="terminal-block">
                    <div className="prompt-line">$ dictation.status</div>
                    <p>
                      {dictating
                        ? "listening..."
                        : dictationAvailable === false
                          ? "unsupported in this browser"
                          : "ready"}
                    </p>
                    <p>
                      {dictationAvailable === false
                        ? "Use Chrome or Edge on localhost to get live speech-to-text typing."
                        : "Click start_dictation(), allow microphone access, and speak into the description field."}
                    </p>
                  </div>
                  <div className="button-row">
                    <button className="secondary" disabled={busy} onClick={toggleDictation} type="button">
                      {dictating ? "stop_dictation()" : "start_dictation()"}
                    </button>
                  </div>
                </div>

                <div className="stage-block">
                  <div className="prompt-line">$ prompt --field attachments</div>
                  <label className="upload">
                    <span className="label-prefix">&gt; attachments[]</span>
                    <input accept={inputAccept} multiple onChange={syncFiles} ref={fileInputRef} type="file" />
                  </label>
                  <div className="terminal-block">
                    <div className="prompt-line">$ ls attachments</div>
                    <p>{selectedFiles.length ? selectedFiles.join("\n") : "no files attached yet"}</p>
                  </div>
                </div>

                <div className="button-row">
                  <button disabled={busy} onClick={submitBrief} type="button">
                    {busy ? "ingest_brief()" : "create_brief()"}
                  </button>
                </div>
              </div>
            ) : null}

            {bundle && bundle.brief.status === "awaiting_clarification" ? (
              <div className="form">
                <div className="stage-block">
                  <div className="prompt-line">$ open brief/structured_summary</div>
                  <div className="terminal-block">
                    <p>{bundle.brief.structured_brief}</p>
                  </div>
                </div>

                <div className="stage-block">
                  <div className="prompt-line">$ answer open_questions[]</div>
                  <div className="stack">
                    {bundle.brief.open_questions.map((item) => (
                      <label key={item.question}>
                        <span className="label-prefix">&gt; {item.question}</span>
                        <small>{item.reason}</small>
                        <textarea
                          onChange={(event) =>
                            setAnswers((current) => ({
                              ...current,
                              [item.question]: event.target.value
                            }))
                          }
                          rows={3}
                          value={answers[item.question] ?? ""}
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="button-row">
                  <button disabled={busy} onClick={approveBrief} type="button">
                    {busy ? "approve_brief()" : "approve_brief_and_lock_scope()"}
                  </button>
                </div>
              </div>
            ) : null}

            {bundle && bundle.brief.status === "approved" ? (
              <div className="form">
                <div className="stage-block">
                  <div className="prompt-line">$ review strategy_analysis</div>
                  <div className="terminal-block">
                    <p>{bundle.brief.strategy_summary}</p>
                    <p>risks: {bundle.brief.risks.join(", ")}</p>
                    <p>stakeholders: {bundle.brief.stakeholders.join(", ")}</p>
                    <p>dependencies: {bundle.brief.dependencies.join(", ")}</p>
                  </div>
                </div>
                <div className="button-row">
                  <button disabled={busy} onClick={generateTasks} type="button">
                    {busy ? "generate_tasks()" : "generate_tasks_and_fidelity_goals()"}
                  </button>
                </div>
              </div>
            ) : null}

            {bundle && bundle.brief.status === "tasks_generated" ? (
              <div className="form">
                <div className="stage-block">
                  <div className="prompt-line">$ tasks.created</div>
                  <div className="stack">
                    {bundle.tasks.map((task) => (
                      <article className="card" key={task.task_id}>
                        <div className="row">
                          <strong>{task.title}</strong>
                          <span className="badge">{task.status}</span>
                        </div>
                        <p>{task.summary}</p>
                        <pre>{task.acceptance_criteria.join("\n")}</pre>
                      </article>
                    ))}
                  </div>
                </div>

                <div className="stage-block">
                  <div className="prompt-line">$ fidelity_goals.created</div>
                  <div className="stack">
                    {bundle.fidelity_goals.map((goal) => (
                      <article className="card" key={goal.goal_id}>
                        <div className="row">
                          <strong>{goal.statement}</strong>
                          <span className="badge">{goal.coverage_score ?? "n/a"}</span>
                        </div>
                        <p>{goal.gap_notes.join(" ")}</p>
                      </article>
                    ))}
                  </div>
                </div>
                <div className="button-row">
                  <button disabled={busy} onClick={generatePlans} type="button">
                    {busy ? "sync_jira_and_generate_plans()" : "sync_jira_and_generate_plans()"}
                  </button>
                </div>
              </div>
            ) : null}

            {bundle && (bundle.brief.status === "plans_ready" || bundle.brief.status === "in_progress") ? (
              <div className="form">
                <div className="stage-block">
                  <div className="prompt-line">$ jira_and_implementation_plans.ready</div>
                  <div className="stack">
                    {bundle.tasks.map((task) => (
                      <article className="card" key={task.task_id}>
                        <div className="row">
                          <strong>{task.title}</strong>
                          <span className="badge">{task.status}</span>
                        </div>
                        <p>{task.summary}</p>
                        <small>
                          jira: {task.jira_ticket_key ?? "not created"} {task.jira_url ? `| ${task.jira_url}` : ""}
                        </small>
                        <label>
                          <span className="label-prefix">&gt; implementation_plan</span>
                          <textarea
                            onChange={(event) =>
                              setPlanEdits((current) => ({
                                ...current,
                                [task.task_id]: event.target.value
                              }))
                            }
                            rows={10}
                            value={planEdits[task.task_id] ?? task.implementation_plan}
                          />
                        </label>
                        <div className="button-row">
                          <button disabled={busy} onClick={() => savePlanReview(task.task_id)} type="button">
                            save_reviewed_plan()
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          <section className="panel panel-aside">
            <div className="panel-header">
              <span>airtable_schema</span>
              <span>{schema?.tables.length ?? 0} table(s)</span>
            </div>
            <div className="stack compact-stack">
              {schema?.tables.map((table) => (
                <article className="card" key={table.name}>
                  <strong>{table.name}</strong>
                  <p>{table.description}</p>
                  <small>{table.fields.map((field) => field.name).join(", ")}</small>
                </article>
              ))}
            </div>
          </section>
        </div>

        <div className="status-line">
          <span className="prompt">$ status</span>
          <span>{message || "Forge ready for a new brief."}</span>
        </div>
      </section>

      {bundle ? (
        <div className="grid">
          <section className="panel">
            <div className="panel-header">
              <span>brief_stage_log</span>
              <span>{bundle.brief.status}</span>
            </div>
            <div className="stack">
              {bundle.brief.stage_log.map((stage) => (
                <article className="card" key={stage.name}>
                  <div className="row">
                    <strong>{stage.name}</strong>
                    <span className={`badge badge-${stage.status}`}>{stage.status}</span>
                  </div>
                  <p>{stage.summary}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <span>record_ids</span>
              <span>sync metadata</span>
            </div>
            <div className="terminal-block">
              <p>brief_id: {bundle.brief.brief_id}</p>
              <p>airtable_record_id: {bundle.brief.airtable_record_id ?? "not synced"}</p>
              <p>task_count: {bundle.tasks.length}</p>
              <p>goal_count: {bundle.fidelity_goals.length}</p>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
