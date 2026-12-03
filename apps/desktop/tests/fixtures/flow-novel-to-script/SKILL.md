---
name: novel-to-script
description: Adapt a novel chapter into a short-drama script, step by step
version: 1.0.0
tags:
  - session
  - writing
---

# Novel to short drama

Answer in plain text only. Follow the step the user is on, keep every constraint
they state, and never add commentary, prefaces, or markdown fences.

The production flow is declared in `flow.json`: the chapter, the beats, the
scenes and the dialogue. A step builds on the text of the steps before it.
