"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  approveForgeBrief,
  createForgeBrief,
  generateForgeCode,
  generateForgePlans,
  generateForgeTasks,
  getForgeSchema,
  runForgeQa,
  reviewForgeTaskPlan
} from "@/lib/api";
import { AirtableSchema, ForgeBundle } from "@/lib/types";

const inputAccept = ".txt,.md,.pdf,.png,.jpg,.jpeg,.webp,.wav,.mp3,.m4a,.webm";

type FeedStatus = "info" | "running" | "success" | "error";

type FeedEntry = {
  id: string;
  actor: string;
  message: string;
  status: FeedStatus;
  at: string;
};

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
  const [currentAgent, setCurrentAgent] = useState("idle");
  const [feed, setFeed] = useState<FeedEntry[]>([
    {
      id: "boot",
      actor: "system",
      message: "Forge console online. Waiting for a new brief.",
      status: "info",
      at: new Date().toLocaleTimeString()
    }
  ]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const stageKeysRef = useRef<Set<string>>(new Set());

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
    if (bundle.brief.status === "code_generated") return "codegen";
    if (bundle.brief.status === "qa_complete") return "qa";
    return "intake";
  }, [bundle]);

  const descriptionValue = interimTranscript
    ? `${description}${description.trim() ? " " : ""}${interimTranscript}`.trim()
    : description;

  function pushFeed(actor: string, messageText: string, status: FeedStatus = "info") {
    setFeed((current) => [
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        actor,
        message: messageText,
        status,
        at: new Date().toLocaleTimeString()
      },
      ...current
    ]);
  }

  useEffect(() => {
    if (!bundle) return;
    bundle.brief.stage_log.forEach((stage) => {
      const key = `${stage.name}:${stage.status}:${stage.summary}`;
      if (stageKeysRef.current.has(key)) return;
      stageKeysRef.current.add(key);
      pushFeed(stage.name, stage.summary || `${stage.name} updated.`, stage.status === "failed" ? "error" : stage.status === "running" ? "running" : stage.status === "completed" ? "success" : "info");
    });
  }, [bundle]);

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
    setCurrentAgent("intake_agent");
    setMessage("");
    pushFeed("intake_agent", "Collecting product input, attachments, and repo target.", "running");
    pushFeed("strategy_agent", "Standing by to structure the brief and flag open questions.", "info");
    try {
      const created = await createForgeBrief(formData);
      setBundle(created);
      const nextAnswers: Record<string, string> = {};
      created.brief.open_questions.forEach((item) => {
        nextAnswers[item.question] = item.answer ?? "";
      });
      setAnswers(nextAnswers);
      setMessage("Forge brief created. Resolve the open questions before task generation.");
      pushFeed("intake_agent", "Structured brief created and clarification gate opened.", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to create brief");
      pushFeed("intake_agent", error instanceof Error ? error.message : "Failed to create brief", "error");
    } finally {
      setCurrentAgent("idle");
      setBusy(false);
    }
  }

  async function approveBrief() {
    if (!bundle) return;
    setBusy(true);
    setCurrentAgent("pm_gate");
    pushFeed("pm_gate", "Locking answers and approving the brief for task generation.", "running");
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
      pushFeed("pm_gate", "Clarifications captured. Execution scope is now approved.", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Approval failed");
      pushFeed("pm_gate", error instanceof Error ? error.message : "Approval failed", "error");
    } finally {
      setCurrentAgent("idle");
      setBusy(false);
    }
  }

  async function generateTasks() {
    if (!bundle) return;
    setBusy(true);
    setCurrentAgent("task_agent");
    pushFeed("task_agent", "Breaking the approved brief into Airtable tasks and fidelity goals.", "running");
    try {
      const generated = await generateForgeTasks(bundle.brief.brief_id);
      setBundle(generated);
      setMessage("Tasks and fidelity goals generated. Ready for Jira sync and planning stages.");
      pushFeed("task_agent", `Generated ${generated.tasks.length} tasks and ${generated.fidelity_goals.length} fidelity goals.`, "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Task generation failed");
      pushFeed("task_agent", error instanceof Error ? error.message : "Task generation failed", "error");
    } finally {
      setCurrentAgent("idle");
      setBusy(false);
    }
  }

  async function generatePlans() {
    if (!bundle) return;
    setBusy(true);
    setCurrentAgent("jira_planning_agents");
    pushFeed("jira_agent", "Creating Jira tickets for approved execution tasks.", "running");
    pushFeed("planning_agent", "Drafting implementation plans for each task.", "info");
    try {
      const generated = await generateForgePlans(bundle.brief.brief_id);
      setBundle(generated);
      const nextEdits: Record<string, string> = {};
      generated.tasks.forEach((task) => {
        nextEdits[task.task_id] = task.implementation_plan;
      });
      setPlanEdits(nextEdits);
      setMessage("Jira sync completed and implementation plans are ready for review.");
      pushFeed("jira_agent", `Synced ${generated.tasks.filter((task) => task.jira_ticket_key).length} Jira tickets.`, "success");
      pushFeed("planning_agent", "Implementation plans are ready for inline review.", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Plan generation failed");
      pushFeed("planning_agent", error instanceof Error ? error.message : "Plan generation failed", "error");
    } finally {
      setCurrentAgent("idle");
      setBusy(false);
    }
  }

  async function savePlanReview(taskId: string) {
    const implementationPlan = planEdits[taskId] ?? "";
    setBusy(true);
    setCurrentAgent("review_gate");
    pushFeed("review_gate", `Saving reviewed implementation plan for ${taskId}.`, "running");
    try {
      const updated = await reviewForgeTaskPlan(taskId, implementationPlan);
      setBundle(updated);
      setMessage("Implementation plan saved back into Forge.");
      pushFeed("review_gate", "Reviewed plan saved.", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to save plan");
      pushFeed("review_gate", error instanceof Error ? error.message : "Failed to save plan", "error");
    } finally {
      setCurrentAgent("idle");
      setBusy(false);
    }
  }

  async function generateCode() {
    if (!bundle) return;
    setBusy(true);
    setCurrentAgent("codegen_agent");
    pushFeed("codegen_agent", "Reading approved plans, repo context, and generating code changes.", "running");
    pushFeed("workspace_agent", "Preparing the target repository for file writes.", "info");
    try {
      const updated = await generateForgeCode(bundle.brief.brief_id);
      setBundle(updated);
      setMessage("Code generation completed and changes were applied to the target repo.");
      pushFeed("workspace_agent", "Code changes applied to the target repo.", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Code generation failed");
      pushFeed("workspace_agent", error instanceof Error ? error.message : "Code generation failed", "error");
    } finally {
      setCurrentAgent("idle");
      setBusy(false);
    }
  }

  async function runQa() {
    if (!bundle) return;
    setBusy(true);
    setCurrentAgent("qa_agent");
    pushFeed("qa_agent", "Running validation commands against the target repo.", "running");
    try {
      const updated = await runForgeQa(bundle.brief.brief_id);
      setBundle(updated);
      setMessage("QA validation finished. Review the test results below.");
      pushFeed("qa_agent", "QA validation finished. Results captured per task.", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "QA validation failed");
      pushFeed("qa_agent", error instanceof Error ? error.message : "QA validation failed", "error");
    } finally {
      setCurrentAgent("idle");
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
        pushFeed("dictation_agent", "Microphone connected. Streaming speech into the brief.", "running");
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
        pushFeed("dictation_agent", "Dictation stopped.", "info");
      };
      recognition.onerror = (event: any) => {
        const reason = event?.error ? ` (${event.error})` : "";
        setDictating(false);
        setInterimTranscript("");
        setMessage(`Dictation stopped unexpectedly${reason}.`);
        pushFeed("dictation_agent", `Dictation stopped unexpectedly${reason}.`, "error");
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

            <div className="terminal-block">
              <div className="prompt-line">$ agent.status</div>
              <p>current_agent: {currentAgent}</p>
              <p>pipeline: {busy ? "running" : "idle"}</p>
              <p>
                repo_mode: {repoPath.trim() ? "user-specified target repo" : "default target repo / greenfield fallback"}
              </p>
            </div>

            <div className="stage-tracker">
              {["intake", "clarify", "approve", "tasks", "plans", "codegen", "qa"].map((step, index) => (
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
                <div className="button-row">
                  <button disabled={busy} onClick={generateCode} type="button">
                    {busy ? "generate_code()" : "generate_code_and_apply()"}
                  </button>
                </div>
              </div>
            ) : null}

            {bundle && (bundle.brief.status === "code_generated" || bundle.brief.status === "qa_complete") ? (
              <div className="form">
                <div className="stage-block">
                  <div className="prompt-line">$ code_generation.applied</div>
                  <div className="stack">
                    {bundle.tasks.map((task) => (
                      <article className="card" key={task.task_id}>
                        <div className="row">
                          <strong>{task.title}</strong>
                          <span className="badge">{task.status}</span>
                        </div>
                        <p>applied files: {task.applied_files.length}</p>
                        <pre>{task.applied_files.join("\n") || "No applied files recorded."}</pre>
                      </article>
                    ))}
                  </div>
                </div>

                <div className="button-row">
                  <button disabled={busy} onClick={runQa} type="button">
                    {busy ? "run_qa_validation()" : "run_qa_validation()"}
                  </button>
                </div>
              </div>
            ) : null}

            {bundle && bundle.brief.status === "qa_complete" ? (
              <div className="form">
                <div className="stage-block">
                  <div className="prompt-line">$ qa_validation.results</div>
                  <div className="stack">
                    {bundle.tasks.map((task) => (
                      <article className="card" key={`${task.task_id}-qa`}>
                        <div className="row">
                          <strong>{task.title}</strong>
                          <span className="badge">{task.test_status}</span>
                        </div>
                        <pre>{task.test_results || "No QA output captured."}</pre>
                      </article>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          <section className="panel panel-aside">
            <div className="panel-header">
              <span>execution_feed</span>
              <span>{feed.length} event(s)</span>
            </div>
            <div className="stack compact-stack">
              {feed.slice(0, 12).map((entry) => (
                <article className="card" key={entry.id}>
                  <div className="row">
                    <strong>{entry.actor}</strong>
                    <span className={`badge badge-${entry.status}`}>{entry.status}</span>
                  </div>
                  <p>{entry.message}</p>
                  <small>{entry.at}</small>
                </article>
              ))}
            </div>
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
