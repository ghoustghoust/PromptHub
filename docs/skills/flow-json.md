# Skill flow.json

A Skill package can declare an N-step production flow in a `flow.json` file next
to its `SKILL.md`. When a Skill with a valid `flow.json` is selected, Session
offers a Flow mode beside Chat and shows the Skill's own steps. A Skill without
the file adds no template, so a conversation with nothing stored yet offers Chat
only. The file is part of the package: the existing import, export and sync
paths keep the whole Skill directory, so it travels with `SKILL.md`. It is data
only - the app never runs Skill scripts from it.

## Where the file lives

```text
my-skill/
├── SKILL.md
└── flow.json
```

`flow.json` sits at the Skill package root. It is optional. Only an absent file
means "this Skill declares no flow template"; a file that exists but is
unreadable or invalid is reported as an error instead of being treated as
absent.

## Chat only and stored flows

Flow mode is offered when the selected Skill declares a template or the
conversation already stores a flow. A Skill without `flow.json` contributes no
template, so a conversation started from it, with nothing stored yet, offers
Chat only. A conversation that already stores a flow keeps Flow mode with its
own steps and versions even when the selected Skill has no template; the owner
rule below still decides whether a step may run.

## Template shape

A template has an `id`, a human `title`, an integer `version` of at least `1`,
and a non-empty `steps` array of at most 30 steps.

| Field     | Required | Meaning                                                  |
| :-------- | :------- | :------------------------------------------------------- |
| `id`      | yes      | Template slug, `^[a-z0-9][a-z0-9-]{0,63}$` (case-insensitive). |
| `title`   | yes      | Name shown for the flow.                                 |
| `version` | yes      | Positive integer template revision.                      |
| `steps`   | yes      | 1 to 30 steps, executed top to bottom.                   |

Each entry in `steps` carries its own fields:

| Field       | Required | Meaning                                                             |
| :---------- | :------- | :------------------------------------------------------------------ |
| `id`        | yes      | Step slug, unique within the template, same pattern as the template id. |
| `title`     | yes      | Step name shown in the step rail and card.                          |
| `kind`      | yes      | `text` or `unit`.                                                   |
| `dependsOn` | no       | Ids of earlier steps this step builds on; absent means `[]`.        |
| `optional`  | no       | `true` lets the user skip the step; later steps then run without it.|
| `guidance`  | no       | Per-step instruction appended to the Skill text for that step.      |
| `params`    | no       | Unit defaults: `durationSeconds` (1-15), `shotCount` (1-60), `dialogue` (`required`, `optional`, or `none`), `aspectRatio`, `resolution`, and `imageMode` (`text`, `first-frame`, `first-last`, or `references`). |

Step rules:

- Step ids are unique within the template and follow the same slug pattern.
- The template is linear: a step's `dependsOn` may only name earlier steps, so
  the order in the file is the run order. Duplicate dependencies collapse to
  one, and a forward or unknown dependency is rejected.
- A step with no dependency can run first; a step waits until every dependency
  has a saved version or was skipped.
- The template id `legacy-four-stage` is reserved for the migrated four-stage
  flow and cannot be claimed by an authored `flow.json`. That id is exempt from
  the owner-binding rule, so an authored template must never inherit it.

## Step kinds

`text` steps produce plain text and build on their dependencies.

`unit` steps plan one timed video unit. They add their own settings: shot count
(the unit card offers 1-60; a stored value only has to be a positive integer),
clip duration (1-15 seconds, re-checked before the unit runs), and a material
branch (`text`, `first-frame`, `first-last`, or `references`). The material
branch stores each slot's state, so a unit can be planned before its images
exist.

A unit also carries a dialogue requirement: `required` needs at least one
speaker line written as `speaker: line`, `optional` includes dialogue only when
a character speaks, and `none` forbids spoken dialogue. The card defaults to the
step's `params` and stores the user's override per step. `aspectRatio` and
`resolution` are optional output fields; `imageMode` is the material branch the
Skill expects before the user changes it. Each filled material
slot can carry a text description produced by the vision route; the run and
saved version keep that description, while the image pixels are not sent to the
text model. The slot list with its thumbnails and descriptions is the attachment
list delivered with the unit prompt.

## Template snapshot

Creating a flow stores a snapshot of the template with the flow. Editing
`flow.json` afterwards does not rewrite flows that already exist; a new session
created from the Skill picks up the new template. The stored snapshot is what the
Flow mode shows, so a session keeps the steps it was started with.

## Ownership

A flow records the Skill it belongs to in `ownerSkillId`. It is written when the
flow is created from that Skill's template, when a draft flow is handed to a
saved session, or when the user binds an unowned flow.

A non-legacy flow without an owner shows a bind prompt and cannot run a step
until it is bound: a step run sends the selected Skill's instructions, and an
unowned flow would let the wrong Skill write its steps. A flow owned by another
Skill is likewise blocked until that Skill is installed and selected again. If
the owner Skill is no longer installed, this version has no way to hand the flow
to a different Skill: reinstall the owner Skill, or start a new flow from the
current Skill's template in a new session. The legacy four-stage flow is the
only template that does not require an owner.

## Per-step settings and per-unit isolation

Unit settings live on the flow under the step id (`settings["unit-a"]`,
`settings["unit-b"]`, ...). Each unit keeps its own shot count, duration and
material branch: editing one unit does not change the other, and switching
between them restores what each unit stored.

Versions are stored per step id as well. Saving a version of one unit never
writes another unit's history, and a unit version keeps the material branch it
was planned with.

## Errors

- Invalid JSON is reported with the Skill package id; the flow surface cannot
  use the template.
- A template that fails validation is rejected with the offending field, for
  example a duplicate step id, a forward dependency, a missing title, an unknown
  `kind`, an invalid step id, more than 30 steps, or the reserved template id.
- A package without `flow.json` declares no template, so a conversation started
  from it offers Chat only. A conversation that already stores a flow keeps Flow
  mode with its own steps.

## Examples

### Novel to short drama

```json
{
  "id": "novel-to-script",
  "title": "Novel to short drama",
  "version": 1,
  "steps": [
    {
      "id": "chapter",
      "title": "Chapter",
      "kind": "text",
      "dependsOn": []
    },
    {
      "id": "beats",
      "title": "Beats",
      "kind": "text",
      "dependsOn": ["chapter"]
    },
    {
      "id": "scenes",
      "title": "Scenes",
      "kind": "text",
      "dependsOn": ["beats"]
    },
    {
      "id": "dialogue",
      "title": "Dialogue",
      "kind": "text",
      "dependsOn": ["scenes"]
    }
  ]
}
```

### Image prompt

```json
{
  "id": "image-prompt",
  "title": "Image prompt",
  "version": 1,
  "steps": [
    {
      "id": "concept",
      "title": "Concept",
      "kind": "text",
      "dependsOn": []
    },
    {
      "id": "prompt",
      "title": "Prompt",
      "kind": "text",
      "dependsOn": ["concept"]
    },
    {
      "id": "variants",
      "title": "Variants",
      "kind": "text",
      "dependsOn": ["prompt"]
    }
  ]
}
```

### Film: two units

Both units depend on the storyboard, so they become runnable together and each
keeps its own settings and versions.

```json
{
  "id": "film-two-units",
  "title": "Film: two units",
  "version": 1,
  "steps": [
    {
      "id": "outline",
      "title": "Outline",
      "kind": "text",
      "dependsOn": []
    },
    {
      "id": "storyboard",
      "title": "Storyboard",
      "kind": "text",
      "dependsOn": ["outline"]
    },
    {
      "id": "unit-a",
      "title": "Unit A",
      "kind": "unit",
      "dependsOn": ["storyboard"]
    },
    {
      "id": "unit-b",
      "title": "Unit B",
      "kind": "unit",
      "dependsOn": ["storyboard"]
    }
  ]
}
```
