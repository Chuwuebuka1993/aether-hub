# AFA Tool Runtime

The tool runtime supplies permission-checked tools for agent executors.

## Registry and approval contract

- Tools declare a stable name, description, permission class, strict object input schema, handler, and optional safe approval-summary formatter.
- Permission classes are `read`, `write`, `network`, and `compute`.
- Every invocation requires the matching permission granted to that task.
- Every non-read invocation additionally requires approval for that exact tool name.
- Approval previews contain only a tool name, permission, and sanitized summary. They must not include file contents, credentials, prompts, or raw tool arguments.
- Inputs are validated before preview and invocation. Unknown keys are rejected when `additionalProperties: false`.
- The bounded in-memory audit trail records tool name, permission, outcome, timestamp, and a sanitized reason. It does not store prompts, file contents, or tool arguments.

## Workspace tools

`createWorkspaceTools({ rootDir })` returns:

- `workspace.list`: list up to 200 names in a directory.
- `workspace.read`: read UTF-8 text files up to 1 MiB.
- `workspace.write`: write UTF-8 text files up to 1 MiB, mode 0600, requiring both a task write grant and an explicit approval.

Paths must be relative and cannot contain traversal segments, absolute paths, backslashes, or symlinks. The workspace root must already exist; parent directories are not created automatically. Shell execution, arbitrary code execution, network access, browser automation, and external submissions are not included.

## Scholarly research tool

`createResearchTools()` exposes `research.crossref.search` and `research.arxiv.search` only when the server operator explicitly enables the `network` permission class. They call fixed HTTPS scholarly endpoints, reject redirects, use a bounded timeout, cap response size at 1 MiB, return at most 10 sanitized records and truncate abstracts/summaries. The arXiv adapter constrains query syntax and parses a bounded Atom feed without external entities. Neither tool accepts arbitrary URLs, follows user-supplied hosts, crawls websites or submits data. Each invocation requires both a per-task network grant and an explicit approval.

## Agent integration

The task runtime exposes a `requestTool(name, input)` callback to its executor. Read tools run under the task's read grant. Write, network, and compute tools pause the task in `awaiting_approval`; the task resumes only after the authenticated approval endpoint approves or denies the matching pending request. Cancelling a task aborts a pending approval wait.

The browser Agent workspace lets the owner grant read access by default and optionally grant write or network access per task when the server advertises those capabilities. A write or network grant is not approval: every such operation still pauses for a separate user decision.

The model-router service initializes workspace tools only when `AFA_WORKSPACE_ROOT` points to an existing workspace directory. Its local Ollama planner emits native structured tool calls, which are validated before reaching the registry. The optional Crossref research tool is registered only when network permission is enabled.

## Remaining production work

Tool registry audit records and task state are currently in memory. Persistent audit storage, multi-user ownership isolation, workspace quotas, stronger filesystem race resistance, user-visible audit history, and structured model tool planning are not complete. Do not expose the service publicly until the existing TLS, ingress, session, and origin controls are correctly configured.
