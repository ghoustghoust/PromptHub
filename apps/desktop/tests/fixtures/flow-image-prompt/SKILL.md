---
name: image-prompt
description: Turn a concept into an image prompt and a set of variants
version: 1.0.0
tags:
  - session
  - image
---

# Image prompt

Answer in plain text only. Follow the step the user is on, keep every constraint
they state, and never add commentary, prefaces, or markdown fences.

The production flow is declared in `flow.json`: the concept, the prompt and the
variants. A step builds on the text of the steps before it.
