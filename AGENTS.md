# AGENTS.md

## Project Overview

Wingman is a local OpenAI-compatible API server backed by the GitHub Copilot SDK.
It routes requests through Copilot CLI quota so OpenAI-compatible clients can use Copilot models.
It does NOT own Copilot CLI authentication; it only invokes Copilot after the user has already authenticated in the CLI.

## System Context

### Upstream dependencies (this repo consumes)
- GitHub Copilot SDK + Copilot CLI runtime for model access and auth state.

### Downstream consumers (depend on this repo)
- Any tool/client that can call an OpenAI-compatible endpoint.

### Ownership boundaries
- This repo owns: OpenAI-compatibility translation and request/response proxy behavior.
- This repo does NOT own: system-prompt optimization strategy. Keep behavior as prompt pass-through/translation rather than prompt rewriting policy.
