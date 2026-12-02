---
name: session-flow-demo
description: Session flow demo Skill with a three-step production flow
version: 1.0.0
tags:
  - session
  - demo
---

# Session Flow Demo

Answer in plain text only. Follow the step the user is on, keep every constraint
they state, and never add commentary, prefaces, or markdown fences.

The production flow is declared in `flow.json`: a brief, an optional moodboard
and the final prompts. A step builds on the text of the steps before it.
