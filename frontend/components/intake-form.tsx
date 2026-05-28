"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  approveForgeBrief,
  createForgeBrief,
  generateForgeCode,
  generateForgePlans,
  generateForgeTasks,
  reviewForgeTaskPlan,
  runForgeQa,
} from "@/lib/api";
import { ForgeBundle } from "@/lib/types";

const ATTACH_ACCEPT = ".txt,.md,.pdf,.png,.jpg,.jpeg,.webp,.wav,.mp3,.m4a,.webm";

const SAMPLE_DESCRIPTION = `Right now our checkout is one-item-at-a-time and customers HATE it. Need a real cart so people can add multiple things, see a subtotal, edit quantities, then check out once. Sarah from CX is begging for this.

Also need to let people return items. Support is drowning in "how do I return this" emails. Want a self-serve flow.

Should be live by end of Q3 ideally. Don't break the existing single-item checkout flow — too risky.

Mobile web is the priority. Native apps later, maybe.

Loop in finance about the refund handling — they have opinions.`;

const PIPELINE = [
  { key: "intake", short: "PARSE", label: "Parse multimodal brief" },
  { key: "clarify", short: "CLARIFY", label: "Ask open questions" },
  { key: "approve", short: "APPROVE", label: "Lock scope" },
  { key: "tasks", short: "TASKS", label: "Break into tasks" },
  { key: "plans", short: "PLAN", label: "Draft + sync Jira" },
  { key: "codegen", short: "CODE", label: "Generate code" },
  { key: "qa", short: "QA", label: "Run tests" },
] as const;

type PipelineKey = (typeof PIPELINE)[number]["key"];

export function IntakeForm() {
  // --- form state ---
  const [requesterName, setRequesterName] = useState("Shrivarshini");
  const [title, setTitle] = useState("Shopping cart + returns");
  const [productArea, setProductArea] = useState("Web e-commerce");
  const [repoPath, setRepoPath] = useState("");
  const [description, setDescription] = useState(SAMPLE_DESCRIPTION);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);

  // --- pipeline state ---
  const [bundle, setBundle] = useState<ForgeBundle | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("");
  const [toast, setToast] = useState<string>("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [planEdits, setPlanEdits] = useState<Record<string, string>>({});
  const [previousScore, setPreviousScore] = useState<number | null>(null);

  // --- dictation state ---
  const [dictating, setDictating] = useState(false);
  const [dictationAvailable, setDictationAvailable] = useState<boolean | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const ok = Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    setDictationAvailable(ok);
  }, []);

  // Track which pipeline stage we're at, derived from brief.status.
  const currentStep: PipelineKey = useMemo(() => {
    if (!bundle) return "intake";
    const s = bundle.brief.status;
    if (s === "awaiting_clarification") return "clarify";
    if (s === "approved") return "approve";
    if (s === "tasks_generated") return "tasks";
    if (s === "plans_ready" || s === "in_progress") return "plans";
    if (s === "code_generated") return "codegen";
    if (s === "qa_complete") return "qa";
    return "intake";
  }, [bundle]);

  const score = bundle?.brief.health_score ?? null;
  const scoreReason = bundle?.brief.health_score_reason ?? "";
  const scoreColor =
    score === null ? "idle" : score < 70 ? "red" : score < 85 ? "amber" : "green";
  const scoreVerdict =
    score === null
      ? "Awaiting parse"
      : score < 70
        ? "Not ready — answer the open questions."
        : score < 85
          ? "Improving — still missing some clarity."
          : "Ready for engineering.";
  const climbDelta =
    previousScore !== null && score !== null && previousScore !== score
      ? score - previousScore
      : null;

  const descriptionValue = interimTranscript
    ? `${description}${description.trim() ? " " : ""}${interimTranscript}`.trim()
    : description;

  function flash(message: string) {
    setToast(message);
    window.clearTimeout((flash as any).__t);
    (flash as any).__t = window.setTimeout(() => setToast(""), 5000);
  }

  async function submitBrief() {
    if (!title.trim() || !productArea.trim()) {
      flash("Title and product area are required.");
      return;
    }
    const formData = new FormData();
    formData.append("title", title);
    formData.append("product_area", productArea);
    formData.append("description_text", description);
    formData.append("repo_path", repoPath);
    formData.append("requester_name", requesterName);
    const files = fileInputRef.current?.files;
    if (files) Array.from(files).forEach((file) => formData.append("files", file));

    setBusy(true);
    setBusyLabel("Parsing brief…");
    try {
      const created = await createForgeBrief(formData);
      const nextAnswers: Record<string, string> = {};
      created.brief.open_questions.forEach((q) => {
        nextAnswers[q.question] = q.answer ?? "";
      });
      setAnswers(nextAnswers);
      setPreviousScore(null);
      setBundle(created);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Failed to create brief");
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  }

  async function approveBrief() {
    if (!bundle) return;
    setBusy(true);
    setBusyLabel("Recomputing health score with your answers…");
    setPreviousScore(bundle.brief.health_score ?? null);
    try {
      const approved = await approveForgeBrief(
        bundle.brief.brief_id,
        requesterName,
        bundle.brief.open_questions.map((q) => ({
          question: q.question,
          answer: answers[q.question] ?? "",
        })),
      );
      setBundle(approved);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Approval failed");
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  }

  async function generateTasks() {
    if (!bundle) return;
    setBusy(true);
    setBusyLabel("Breaking brief into tasks + fidelity goals…");
    try {
      const updated = await generateForgeTasks(bundle.brief.brief_id);
      setBundle(updated);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Task generation failed");
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  }

  async function generatePlans() {
    if (!bundle) return;
    setBusy(true);
    setBusyLabel("Creating Jira tickets + implementation plans…");
    try {
      const updated = await generateForgePlans(bundle.brief.brief_id);
      const nextEdits: Record<string, string> = {};
      updated.tasks.forEach((task) => {
        nextEdits[task.task_id] = task.implementation_plan;
      });
      setPlanEdits(nextEdits);
      setBundle(updated);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Plan generation failed");
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  }

  async function savePlanReview(taskId: string) {
    const plan = planEdits[taskId] ?? "";
    setBusy(true);
    setBusyLabel("Saving reviewed plan…");
    try {
      const updated = await reviewForgeTaskPlan(taskId, plan);
      setBundle(updated);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Failed to save plan");
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  }

  async function generateCode() {
    if (!bundle) return;
    setBusy(true);
    setBusyLabel("Generating code with the full brief context…");
    try {
      const updated = await generateForgeCode(bundle.brief.brief_id);
      setBundle(updated);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Code generation failed");
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  }

  async function runQa() {
    if (!bundle) return;
    setBusy(true);
    setBusyLabel("Running QA validation…");
    try {
      const updated = await runForgeQa(bundle.brief.brief_id);
      setBundle(updated);
    } catch (e) {
      flash(e instanceof Error ? e.message : "QA failed");
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  }

  function syncFiles() {
    const f = fileInputRef.current?.files;
    setSelectedFiles(f ? Array.from(f).map((file) => file.name) : []);
  }

  function stopDictation() {
    recognitionRef.current?.stop();
    setDictating(false);
    setInterimTranscript("");
  }

  async function toggleDictation() {
    if (dictating) {
      stopDictation();
      return;
    }
    const Ctor =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;
    if (!Ctor) {
      flash("Dictation needs Chrome or Edge on localhost.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      const r = new Ctor();
      r.lang = "en-US";
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 1;
      r.onstart = () => setDictating(true);
      r.onresult = (event: any) => {
        let final = "";
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) final += t;
          else interim += t;
        }
        if (final) {
          setDescription((cur) => `${cur}${cur.trim() ? " " : ""}${final.trim()}`.trim());
        }
        setInterimTranscript(interim.trim());
      };
      r.onend = () => {
        setDictating(false);
        setInterimTranscript("");
      };
      r.onerror = (e: any) => {
        flash(`Dictation stopped${e?.error ? ` (${e.error})` : ""}.`);
        setDictating(false);
        setInterimTranscript("");
      };
      recognitionRef.current = r;
      r.start();
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not start dictation.");
    }
  }

  // Status of each pipeline node (done / active / pending).
  function nodeState(k: PipelineKey): "done" | "active" | "" {
    const order = PIPELINE.map((p) => p.key);
    const ci = order.indexOf(currentStep);
    const i = order.indexOf(k);
    if (i < ci) return "done";
    if (i === ci) return "active";
    return "";
  }

  return (
    <div className="app">
      <div className="topbar">
        <div className="brand">
          <span className="logo">
            ousia<span className="dot">.</span>sh
          </span>
          <span className="tag">brief → tested code, with the human in the loop</span>
        </div>
        <span className="health-dot">live</span>
      </div>

      {/* Hero */}
      <div className="hero">
        <h1>Drop a brief. Watch ousia surface what's missing.</h1>
        <p>
          Photo, audio, text — whatever you have. Seven AI agents run inside Airtable.
          <strong> ousia stops before it assumes</strong>, asks the questions a PM would,
          and only generates code once a human has approved the plan.
        </p>
      </div>

      {/* Pipeline progress — PUCA-style stage track */}
      <div className="pipeline-track" aria-label="pipeline progress">
        <div className="pipeline-row">
          {PIPELINE.map((step, i) => {
            const state = nodeState(step.key);
            return (
              <span key={step.key} style={{ display: "contents" }}>
                <span className={`pstep ${state}`} title={step.label}>
                  <span className="pdot">
                    {state === "done" ? "●" : state === "active" ? "◐" : "○"}
                  </span>
                  <span className="plabel">{step.short}</span>
                </span>
                {i < PIPELINE.length - 1 ? <span className="parrow">→</span> : null}
              </span>
            );
          })}
        </div>
        <div className="pipeline-sub">
          {(() => {
            const active = PIPELINE.find((s) => nodeState(s.key) === "active");
            const done = PIPELINE.filter((s) => nodeState(s.key) === "done").length;
            const total = PIPELINE.length;
            return (
              <>
                <span className="pkv">
                  <span className="pkvk">stage</span>
                  <span className="pkvv">{active ? active.label.toLowerCase() : "—"}</span>
                </span>
                <span className="pkv">
                  <span className="pkvk">progress</span>
                  <span className="pkvv">
                    {done}/{total}
                  </span>
                </span>
                {bundle?.brief.brief_id ? (
                  <span className="pkv">
                    <span className="pkvk">brief</span>
                    <span className="pkvv kbd">{bundle.brief.brief_id}</span>
                  </span>
                ) : null}
                {busyLabel ? (
                  <span className="pkv">
                    <span className="pkvk">running</span>
                    <span className="pkvv blink">{busyLabel}</span>
                  </span>
                ) : null}
              </>
            );
          })()}
        </div>
      </div>

      {/* Intake card — shown until first brief is created */}
      {!bundle ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Drop your brief</h2>
            <span className="hint">Or paste a vague Slack message and watch what happens.</span>
          </div>

          <div className="fieldgrid">
            <div className="field">
              <label>Requester</label>
              <input value={requesterName} onChange={(e) => setRequesterName(e.target.value)} />
            </div>
            <div className="field">
              <label>Title</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="field">
              <label>Product area</label>
              <input value={productArea} onChange={(e) => setProductArea(e.target.value)} />
            </div>
            <div className="field">
              <label>Target repo path (optional)</label>
              <input
                value={repoPath}
                onChange={(e) => setRepoPath(e.target.value)}
                placeholder="../my-app"
              />
            </div>
          </div>

          <div className="field">
            <label>What do you want built?</label>
            <textarea
              value={descriptionValue}
              onChange={(e) => setDescription(e.target.value)}
              rows={10}
            />
          </div>

          <div className="actions">
            <label className="file-trigger">
              <input
                type="file"
                multiple
                accept={ATTACH_ACCEPT}
                ref={fileInputRef}
                onChange={syncFiles}
              />
              📎 Attach files
            </label>
            <button
              type="button"
              className={`mic-trigger ${dictating ? "live" : ""}`}
              onClick={toggleDictation}
              disabled={dictationAvailable === false}
              title={
                dictationAvailable === false
                  ? "Use Chrome or Edge for dictation"
                  : "Dictate into the description field"
              }
            >
              🎤 {dictating ? "Listening…" : "Dictate"}
            </button>
            <span className="attach-list">
              {selectedFiles.length ? selectedFiles.join(", ") : ""}
            </span>
            <div className="spacer" />
            <button className="btn" disabled={busy} onClick={submitBrief}>
              {busy ? busyLabel || "Parsing…" : "Parse brief →"}
            </button>
          </div>
        </section>
      ) : null}

      {/* Brief + score (shown after parse) */}
      {bundle ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>{bundle.brief.title}</h2>
            <span className="hint">{bundle.brief.product_area}</span>
          </div>
          <div className="card-sub">
            Submitted by {bundle.brief.requester_name || "anon"} · status {bundle.brief.status}
          </div>

          <div className="brief-grid">
            <div className="brief-body">{bundle.brief.structured_brief || bundle.brief.raw_request_text}</div>
            <div className="score-wrap">
              <span className="score-label">Health</span>
              <div className={`score-badge ${scoreColor}`}>
                {score === null ? "—" : score}
              </div>
              <span className="score-verdict">{scoreVerdict}</span>
              {climbDelta !== null ? (
                <span className={`score-climb ${climbDelta < 0 ? "neg" : ""}`}>
                  {climbDelta > 0 ? "↑ +" : "↓ "}
                  {climbDelta}
                </span>
              ) : null}
              {scoreReason ? (
                <div style={{ fontSize: 11, color: "var(--ink-dim)", textAlign: "center", marginTop: 6 }}>
                  {scoreReason}
                </div>
              ) : null}
            </div>
          </div>

          {bundle.brief.strategy_summary ? (
            <div style={{ marginTop: 18 }}>
              <div className="card-sub" style={{ marginBottom: 6 }}>
                Strategy
              </div>
              <div style={{ fontSize: 13.5, color: "var(--ink-2)" }}>
                {bundle.brief.strategy_summary}
              </div>
              {bundle.brief.risks.length ? (
                <div className="chip-row">
                  {bundle.brief.risks.map((r, i) => (
                    <span key={`r${i}`} className="chip chip-risk">
                      ⚠ {r}
                    </span>
                  ))}
                </div>
              ) : null}
              {bundle.brief.stakeholders.length ? (
                <div className="chip-row">
                  {bundle.brief.stakeholders.map((s, i) => (
                    <span key={`s${i}`} className="chip chip-person">
                      {s}
                    </span>
                  ))}
                </div>
              ) : null}
              {bundle.brief.dependencies.length ? (
                <div className="chip-row">
                  {bundle.brief.dependencies.map((d, i) => (
                    <span key={`d${i}`} className="chip chip-dep">
                      → {d}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Open questions */}
      {bundle && bundle.brief.status === "awaiting_clarification" ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Open questions</h2>
            <span className="hint">ousia asks before it assumes.</span>
          </div>
          <div className="card-sub">
            Answer these and the score will climb. The pipeline won't advance until you do.
          </div>
          <div className="qlist">
            {bundle.brief.open_questions.map((q, i) => (
              <div key={q.question} className="q">
                <div className="qhead">
                  <span className="qnum">{i + 1}.</span>
                  <span className="qtext">{q.question}</span>
                </div>
                {q.reason ? <div className="qreason">Why it matters: {q.reason}</div> : null}
                <textarea
                  value={answers[q.question] ?? ""}
                  onChange={(e) =>
                    setAnswers((cur) => ({ ...cur, [q.question]: e.target.value }))
                  }
                  placeholder="Your answer…"
                />
              </div>
            ))}
          </div>
          <div className="actions">
            <div className="spacer" />
            <button className="btn" disabled={busy} onClick={approveBrief}>
              {busy ? busyLabel || "Approving…" : "Approve & lock scope →"}
            </button>
          </div>
        </section>
      ) : null}

      {/* After approve: generate tasks */}
      {bundle && bundle.brief.status === "approved" ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Generate tasks</h2>
            <span className="hint">Linked to brief goals + fidelity-scored.</span>
          </div>
          <div className="card-sub">
            Ousia breaks the approved brief into shippable tasks and creates fidelity goals to
            audit coverage. Tasks land in Airtable + Jira in the next step.
          </div>
          <div className="actions">
            <div className="spacer" />
            <button className="btn" disabled={busy} onClick={generateTasks}>
              {busy ? busyLabel || "Generating…" : "Generate tasks →"}
            </button>
          </div>
        </section>
      ) : null}

      {/* Tasks card */}
      {bundle && (bundle.brief.status === "tasks_generated" ||
        bundle.brief.status === "plans_ready" ||
        bundle.brief.status === "in_progress" ||
        bundle.brief.status === "code_generated" ||
        bundle.brief.status === "qa_complete") ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Tasks ({bundle.tasks.length})</h2>
            <span className="hint">Each task is a shippable unit, linked to a brief goal.</span>
          </div>
          <div className="task-list">
            {bundle.tasks.map((task) => (
              <article key={task.task_id} className="task">
                <div className="task-head">
                  <span className="task-title">{task.title}</span>
                  <span className={`task-status ${task.status}`}>{task.status.replace("_", " ")}</span>
                </div>
                <p className="task-summary">{task.summary}</p>
                {task.acceptance_criteria.length ? (
                  <ul className="task-ac">
                    {task.acceptance_criteria.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                ) : null}
                {task.jira_ticket_key ? (
                  <div className="task-jira">
                    Jira:{" "}
                    {task.jira_url ? (
                      <a href={task.jira_url} target="_blank" rel="noreferrer">
                        {task.jira_ticket_key}
                      </a>
                    ) : (
                      task.jira_ticket_key
                    )}
                  </div>
                ) : null}
                {task.implementation_plan ? (
                  <textarea
                    className="task-plan-edit"
                    value={planEdits[task.task_id] ?? task.implementation_plan}
                    onChange={(e) =>
                      setPlanEdits((cur) => ({ ...cur, [task.task_id]: e.target.value }))
                    }
                  />
                ) : null}
                {task.implementation_plan ? (
                  <div className="actions">
                    <div className="spacer" />
                    <button
                      className="btn ghost"
                      disabled={busy}
                      onClick={() => savePlanReview(task.task_id)}
                    >
                      Save reviewed plan
                    </button>
                  </div>
                ) : null}
                {task.applied_files.length ? (
                  <div style={{ marginTop: 8 }}>
                    <div className="card-sub" style={{ marginBottom: 4 }}>
                      Applied files
                    </div>
                    <ul className="applied">
                      {task.applied_files.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {task.test_status !== "not_run" ? (
                  <div style={{ marginTop: 8 }}>
                    <div className="card-sub" style={{ marginBottom: 4 }}>
                      Test result:{" "}
                      <span
                        style={{
                          color:
                            task.test_status === "passed" ? "var(--green)" : "var(--red)",
                          fontWeight: 600,
                        }}
                      >
                        {task.test_status}
                      </span>
                    </div>
                    {task.test_results ? (
                      <pre
                        style={{
                          background: "var(--bg)",
                          border: "1px solid var(--line)",
                          borderRadius: 8,
                          padding: 10,
                          fontSize: 11.5,
                          color: "var(--ink-2)",
                          overflowX: "auto",
                        }}
                      >
                        {task.test_results}
                      </pre>
                    ) : null}
                  </div>
                ) : null}
              </article>
            ))}
          </div>

          {bundle.brief.status === "tasks_generated" ? (
            <div className="actions" style={{ marginTop: 14 }}>
              <div className="spacer" />
              <button className="btn" disabled={busy} onClick={generatePlans}>
                {busy ? busyLabel || "Syncing…" : "Sync Jira + draft plans →"}
              </button>
            </div>
          ) : null}

          {bundle.brief.status === "plans_ready" || bundle.brief.status === "in_progress" ? (
            <div className="actions" style={{ marginTop: 14 }}>
              <div className="spacer" />
              <button className="btn" disabled={busy} onClick={generateCode}>
                {busy ? busyLabel || "Generating…" : "Generate code →"}
              </button>
            </div>
          ) : null}

          {bundle.brief.status === "code_generated" ? (
            <div className="actions" style={{ marginTop: 14 }}>
              <div className="spacer" />
              <button className="btn" disabled={busy} onClick={runQa}>
                {busy ? busyLabel || "Running…" : "Run QA →"}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Fidelity goals */}
      {bundle && bundle.fidelity_goals.length ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Fidelity audit</h2>
            <span className="hint">Did the tasks actually deliver the original goals?</span>
          </div>
          <div className="card-sub">
            Each goal is a verbatim claim from the brief, checked against the generated tasks.
            Red cards mean intent got dropped.
          </div>
          <div className="goal-grid">
            {bundle.fidelity_goals.map((g) => {
              const score = g.coverage_score ?? null;
              const klass =
                score === null ? "" : score >= 0.9 ? "covered" : score >= 0.7 ? "thin" : "dropped";
              const label =
                score === null
                  ? "—"
                  : score >= 0.9
                    ? "✓ COVERED"
                    : score >= 0.7
                      ? "⚠ THIN"
                      : "✗ DROPPED";
              return (
                <div key={g.goal_id} className={`goal ${klass}`}>
                  <div className="goal-head">
                    <span className="goal-stat">{label}</span>
                    <span style={{ fontSize: 11, color: "var(--ink-dim)" }}>
                      {score !== null ? Math.round(score * 100) + "%" : ""}
                    </span>
                  </div>
                  <div className="goal-text">{g.statement}</div>
                  {g.gap_notes.length ? (
                    <div className="goal-notes">{g.gap_notes.join(" · ")}</div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Footer hint */}
      {bundle ? (
        <div style={{ color: "var(--ink-dim)", fontSize: 12, marginTop: 28 }}>
          brief_id: <span className="kbd">{bundle.brief.brief_id}</span>
          {bundle.brief.airtable_record_id ? (
            <>
              {" · "}airtable: <span className="kbd">{bundle.brief.airtable_record_id}</span>
            </>
          ) : null}
        </div>
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
