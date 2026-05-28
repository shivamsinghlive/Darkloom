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
import { MD } from "@/lib/markdown";
import { ForgeBundle, ForgeTask } from "@/lib/types";

const ATTACH_ACCEPT = ".txt,.md,.pdf,.png,.jpg,.jpeg,.webp,.wav,.mp3,.m4a,.webm";

const SAMPLE_DESCRIPTION = `Right now our checkout is one-item-at-a-time and customers HATE it. Need a real cart so people can add multiple things, see a subtotal, edit quantities, then check out once. Sarah from CX is begging for this.

Also need to let people return items. Support is drowning in "how do I return this" emails. Want a self-serve flow.

Should be live by end of Q3 ideally. Don't break the existing single-item checkout flow — too risky.

Mobile web is the priority. Native apps later, maybe.

Loop in finance about the refund handling — they have opinions.`;

const PIPELINE = [
  { key: "intake", short: "Parse", label: "Parse multimodal brief" },
  { key: "clarify", short: "Clarify", label: "Ask open questions" },
  { key: "approve", short: "Approve", label: "Lock scope" },
  { key: "tasks", short: "Tasks", label: "Break into tasks" },
  { key: "plans", short: "Plan", label: "Sync Jira + draft plans" },
  { key: "codegen", short: "Code", label: "Generate code" },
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
  const [expandedPlanIds, setExpandedPlanIds] = useState<Record<string, boolean>>({});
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
      ? null
      : score < 70
        ? "Brief isn't ready to ship — answer the open questions."
        : score < 85
          ? "Improving. Still missing some clarity."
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
    setBusyLabel("Parsing brief, surfacing open questions, scoring readiness…");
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
    setBusyLabel("Re-scoring brief with your answers…");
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
    setBusyLabel("Creating Jira tickets + drafting per-task plans…");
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

  function nodeState(k: PipelineKey): "done" | "active" | "" {
    const order = PIPELINE.map((p) => p.key);
    const ci = order.indexOf(currentStep);
    const i = order.indexOf(k);
    if (i < ci) return "done";
    if (i === ci) return "active";
    return "";
  }

  function togglePlan(taskId: string) {
    setExpandedPlanIds((cur) => ({ ...cur, [taskId]: !cur[taskId] }));
  }

  return (
    <div className="app">
      {/* Top brand row */}
      <header className="topbar">
        <div className="brand">
          <span className="logo">
            ousia<span className="dot">.</span>sh
          </span>
          <span className="tag">brief → tested code, with the human in the loop</span>
        </div>
        {busy ? (
          <span className="live-status">
            <span className="live-dot" />
            {busyLabel || "working…"}
          </span>
        ) : (
          <span className="live-status idle">
            <span className="live-dot" /> ready
          </span>
        )}
      </header>

      {/* Hero — punchy, only on first load */}
      {!bundle ? (
        <section className="hero fade-in">
          <h1>
            Drop a brief.
            <br />
            <span className="accent">Watch ousia surface what's missing.</span>
          </h1>
          <p>
            Photo, audio, text — whatever you have. Seven agents run inside Airtable.
            ousia stops before it assumes, asks the questions a PM would, and only
            generates code once a human has approved the plan.
          </p>
        </section>
      ) : null}

      {/* Pipeline strip — clean PUCA-style */}
      <nav className="pipeline" aria-label="pipeline progress">
        {PIPELINE.map((step, i) => {
          const state = nodeState(step.key);
          return (
            <span key={step.key} className="pwrap">
              <span className={`pstep ${state}`} title={step.label}>
                <span className="pdot">
                  {state === "done" ? "●" : state === "active" ? "◐" : "○"}
                </span>
                <span className="plabel">{step.short}</span>
              </span>
              {i < PIPELINE.length - 1 ? <span className="parrow">›</span> : null}
            </span>
          );
        })}
      </nav>

      {/* Intake card */}
      {!bundle ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Drop your brief</h2>
            <span className="hint">Sample is pre-filled. Replace, edit, or dictate.</span>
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
              <label>Target repo (optional)</label>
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
            <label className="trigger">
              <input
                type="file"
                multiple
                accept={ATTACH_ACCEPT}
                ref={fileInputRef}
                onChange={syncFiles}
              />
              <span className="trigger-icon">📎</span>
              <span>Attach</span>
            </label>
            <button
              type="button"
              className={`trigger ${dictating ? "live" : ""}`}
              onClick={toggleDictation}
              disabled={dictationAvailable === false}
            >
              <span className="trigger-icon">🎤</span>
              <span>{dictating ? "Listening…" : "Dictate"}</span>
            </button>
            {selectedFiles.length ? (
              <span className="attach-list">{selectedFiles.join(", ")}</span>
            ) : null}
            <div className="spacer" />
            <button className="btn btn-primary" disabled={busy} onClick={submitBrief}>
              {busy ? "Parsing…" : "Parse brief →"}
            </button>
          </div>
        </section>
      ) : null}

      {/* Brief card — title + score badge integrated */}
      {bundle ? (
        <section className="card fade-in">
          <div className="brief-head">
            <div className="brief-meta">
              <span className="brief-kicker">{bundle.brief.product_area}</span>
              <h2 className="brief-title">{bundle.brief.title}</h2>
              <span className="brief-sub">
                by {bundle.brief.requester_name || "anon"} ·{" "}
                <span className="kbd">{bundle.brief.brief_id}</span>
              </span>
            </div>
            {score !== null ? (
              <div className="score-block">
                <div className={`score-badge ${scoreColor}`}>{score}</div>
                <div className="score-meta">
                  <div className="score-label">Brief health</div>
                  {scoreVerdict ? <div className="score-verdict">{scoreVerdict}</div> : null}
                  {climbDelta !== null ? (
                    <div className={`score-climb ${climbDelta < 0 ? "neg" : ""}`}>
                      {climbDelta > 0 ? "↑ +" : "↓ "}
                      {climbDelta} from your last run
                    </div>
                  ) : null}
                  {scoreReason ? <div className="score-reason">{scoreReason}</div> : null}
                </div>
              </div>
            ) : null}
          </div>

          {bundle.brief.structured_brief ? (
            <div className="brief-body">
              <MD>{bundle.brief.structured_brief}</MD>
            </div>
          ) : null}

          {bundle.brief.strategy_summary ? (
            <details className="strategy" open={bundle.brief.status === "awaiting_clarification"}>
              <summary>Strategy + risks</summary>
              <div className="strategy-body">
                <p>{bundle.brief.strategy_summary}</p>
                {bundle.brief.risks.length ? (
                  <div className="chip-section">
                    <div className="chip-label">Risks</div>
                    <div className="chip-row">
                      {bundle.brief.risks.map((r, i) => (
                        <span key={`r${i}`} className="chip chip-risk">
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {bundle.brief.stakeholders.length ? (
                  <div className="chip-section">
                    <div className="chip-label">Stakeholders</div>
                    <div className="chip-row">
                      {bundle.brief.stakeholders.map((s, i) => (
                        <span key={`s${i}`} className="chip chip-person">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {bundle.brief.dependencies.length ? (
                  <div className="chip-section">
                    <div className="chip-label">Dependencies</div>
                    <div className="chip-row">
                      {bundle.brief.dependencies.map((d, i) => (
                        <span key={`d${i}`} className="chip chip-dep">
                          {d}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}
        </section>
      ) : null}

      {/* Open questions */}
      {bundle && bundle.brief.status === "awaiting_clarification" ? (
        <section className="card fade-in glow-active">
          <div className="card-head">
            <h2>Open questions</h2>
            <span className="hint">ousia asks before it assumes.</span>
          </div>
          <p className="card-sub">
            Answer these and the score will climb. The pipeline won't advance until you do.
          </p>
          <div className="qlist">
            {bundle.brief.open_questions.map((q, i) => (
              <article key={q.question} className="q">
                <header className="qhead">
                  <span className="qnum">{String(i + 1).padStart(2, "0")}</span>
                  <h3 className="qtext">{q.question}</h3>
                </header>
                {q.reason ? <p className="qreason">{q.reason}</p> : null}
                <textarea
                  value={answers[q.question] ?? ""}
                  onChange={(e) =>
                    setAnswers((cur) => ({ ...cur, [q.question]: e.target.value }))
                  }
                  placeholder="Your answer…"
                />
              </article>
            ))}
          </div>
          <div className="actions">
            <div className="spacer" />
            <button className="btn btn-primary" disabled={busy} onClick={approveBrief}>
              {busy ? "Approving…" : "Approve & lock scope →"}
            </button>
          </div>
        </section>
      ) : null}

      {/* Generate tasks CTA */}
      {bundle && bundle.brief.status === "approved" ? (
        <section className="card fade-in glow-active">
          <div className="card-head">
            <h2>Ready to break it down</h2>
            <span className="hint">Tasks land in Airtable + Jira automatically.</span>
          </div>
          <p className="card-sub">
            Each task gets fidelity-scored against the brief's goals. Anything you wanted
            that no task covers shows up as a red card.
          </p>
          <div className="actions">
            <div className="spacer" />
            <button className="btn btn-primary" disabled={busy} onClick={generateTasks}>
              {busy ? "Generating…" : "Generate tasks →"}
            </button>
          </div>
        </section>
      ) : null}

      {/* Tasks */}
      {bundle && bundle.tasks.length ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Tasks · {bundle.tasks.length}</h2>
            <span className="hint">Each one is a shippable slice of the brief.</span>
          </div>
          <div className="task-list">
            {bundle.tasks.map((task) => (
              <TaskCard
                key={task.task_id}
                task={task}
                planEdit={planEdits[task.task_id] ?? task.implementation_plan}
                onPlanChange={(v) =>
                  setPlanEdits((cur) => ({ ...cur, [task.task_id]: v }))
                }
                expanded={!!expandedPlanIds[task.task_id]}
                onToggle={() => togglePlan(task.task_id)}
                onSave={() => savePlanReview(task.task_id)}
                busy={busy}
              />
            ))}
          </div>

          {bundle.brief.status === "tasks_generated" ? (
            <div className="actions actions-bottom">
              <div className="spacer" />
              <button className="btn btn-primary" disabled={busy} onClick={generatePlans}>
                {busy ? "Syncing…" : "Sync Jira + draft plans →"}
              </button>
            </div>
          ) : null}

          {bundle.brief.status === "plans_ready" || bundle.brief.status === "in_progress" ? (
            <div className="actions actions-bottom">
              <div className="spacer" />
              <button className="btn btn-primary" disabled={busy} onClick={generateCode}>
                {busy ? "Generating…" : "Generate code →"}
              </button>
            </div>
          ) : null}

          {bundle.brief.status === "code_generated" ? (
            <div className="actions actions-bottom">
              <div className="spacer" />
              <button className="btn btn-primary" disabled={busy} onClick={runQa}>
                {busy ? "Running…" : "Run QA →"}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Fidelity audit */}
      {bundle && bundle.fidelity_goals.length ? (
        <section className="card fade-in">
          <div className="card-head">
            <h2>Fidelity audit</h2>
            <span className="hint">Did the tasks deliver the original goals?</span>
          </div>
          <p className="card-sub">
            Red cards mean intent got dropped — the brief said one thing and no task
            covers it.
          </p>
          <div className="goal-grid">
            {bundle.fidelity_goals.map((g) => {
              const s = g.coverage_score ?? null;
              const klass =
                s === null ? "" : s >= 0.9 ? "covered" : s >= 0.7 ? "thin" : "dropped";
              const label =
                s === null
                  ? "—"
                  : s >= 0.9
                    ? "Covered"
                    : s >= 0.7
                      ? "Thin"
                      : "Dropped";
              const icon =
                s === null ? "?" : s >= 0.9 ? "✓" : s >= 0.7 ? "⚠" : "✗";
              return (
                <div key={g.goal_id} className={`goal ${klass}`}>
                  <div className="goal-head">
                    <span className="goal-stat">
                      <span className="goal-icon">{icon}</span> {label}
                    </span>
                    {s !== null ? (
                      <span className="goal-pct">{Math.round(s * 100)}%</span>
                    ) : null}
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

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}

function TaskCard({
  task,
  planEdit,
  onPlanChange,
  expanded,
  onToggle,
  onSave,
  busy,
}: {
  task: ForgeTask;
  planEdit: string;
  onPlanChange: (v: string) => void;
  expanded: boolean;
  onToggle: () => void;
  onSave: () => void;
  busy: boolean;
}) {
  return (
    <article className="task">
      <header className="task-head">
        <h3 className="task-title">{task.title}</h3>
        <span className={`task-status ${task.status}`}>{task.status.replace(/_/g, " ")}</span>
      </header>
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
          <span className="kbd">{task.jira_ticket_key}</span>
          {task.jira_url ? (
            <>
              {" "}
              ·{" "}
              <a href={task.jira_url} target="_blank" rel="noreferrer">
                open in Jira ↗
              </a>
            </>
          ) : null}
        </div>
      ) : null}
      {task.implementation_plan ? (
        <div className="task-plan-wrap">
          <button className="task-plan-toggle" onClick={onToggle} type="button">
            {expanded ? "Hide plan ↑" : "Review plan ↓"}
          </button>
          {expanded ? (
            <>
              <textarea
                className="task-plan-edit"
                value={planEdit}
                onChange={(e) => onPlanChange(e.target.value)}
              />
              <div className="actions">
                <div className="spacer" />
                <button className="btn btn-ghost" disabled={busy} onClick={onSave}>
                  Save reviewed plan
                </button>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {task.applied_files.length ? (
        <div className="task-files">
          <div className="task-files-label">Applied files</div>
          <ul>
            {task.applied_files.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {task.test_status !== "not_run" ? (
        <div className={`task-tests task-tests-${task.test_status}`}>
          <strong>Tests:</strong> {task.test_status}
          {task.test_results ? <pre>{task.test_results}</pre> : null}
        </div>
      ) : null}
    </article>
  );
}
