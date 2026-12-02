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

## Agent integration

The task runtime exposes a `requestTool(name, input)` callback to its executor. Read tools run under the task's read grant. Write, network, and compute tools pause the task in `awaiting_approval`; the task resumes only after the authenticated approval endpoint approves or denies the matching pending request. Cancelling a task aborts a pending approval wait.

The browser Agent workspace lets the owner grant read access by default and optionally grant write access per task. A write grant is not approval: every write still pauses for a separate user decision.

The model-router service initializes workspace tools only when `AFA_WORKSPACE_ROOT` points to an existing workspace directory. The default model adapter still returns text and does not yet emit structured tool calls; a future model/tool planner must call the executor's `requestTool` callback. No arbitrary model-generated tool arguments are executed directly.

## Remaining production work

Tool registry audit records and task state are currently in memory. Persistent audit storage, multi-user ownership isolation, workspace quotas, stronger filesystem race resistance, user-visible audit history, and structured model tool planning are not complete. Do not expose the service publicly until the existing TLS, ingress, session, and origin controls are correctly configured.
