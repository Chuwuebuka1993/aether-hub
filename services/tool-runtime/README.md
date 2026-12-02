# AFA Tool Runtime

This module provides a permissioned registry and a confined filesystem workspace for future agent tool execution.

## Registry contract

- Tools declare a stable name, description, permission class, strict JSON-like input schema, and handler.
- Permission classes are `read`, `write`, `network`, and `compute`.
- Every invocation requires the matching permission in the task context.
- Every non-read invocation additionally requires explicit approval for that exact tool name.
- Inputs are schema-validated; unknown keys are rejected when `additionalProperties: false`.
- A bounded audit trail records tool name, permission, outcome, timestamp, and a sanitized reason. It does not store prompts, file contents, or tool arguments.

## Workspace tools

`createWorkspaceTools({ rootDir })` returns three tools:

- `workspace.list`: list up to 200 names from a workspace directory.
- `workspace.read`: read UTF-8 text files up to 1 MiB.
- `workspace.write`: write UTF-8 text files up to 1 MiB, mode 0600, requiring explicit approval.

Paths must be relative and cannot contain traversal segments, absolute paths, backslashes, or symlinks. The workspace root must already exist. Parent directories must already exist; tools do not create directories. Shell execution, arbitrary code execution, network access, browser automation, and external submissions are not included.

## Integration boundary

These primitives are not exposed as public HTTP endpoints and are not yet invoked by the v0.6 task executor. The next integration phase must add per-task permission grants, user-visible approval records, cancellation propagation, persistent audit storage, and multi-user workspace isolation before enabling agent-driven tool calls.
