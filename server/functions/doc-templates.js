export const DOC_TEMPLATES = {
  blank: { title: 'Untitled', body: '' },
  gdd: {
    title: 'Game Design Document',
    body: `# Game Design Document

## 1. Vision
> One-sentence pitch:

**Genre / Platform / Audience:**

## 2. Design pillars
1.
2.
3.

## 3. Core loop
Describe the moment-to-moment loop, the session loop and the long-term loop. (Tip: draw it on a *core-loop* flowchart board.)

## 4. Mechanics & systems
| System | Description | Risk |
|---|---|---|

## 5. Progression & economy

## 6. Narrative & world

## 7. Art direction & audio

## 8. Technical overview & target specs

## 9. Scope, milestones & risks

## 10. Open questions
`,
  },
  'tech-spec': {
    title: 'Technical Spec',
    body: `# Technical Spec

**Owner:** · **Status:** Draft · **Reviewers:**

## Problem
## Goals / non-goals
## Proposed design
## Alternatives considered
## Performance budget (CPU / GPU / memory / load time)
## Test plan
## Rollout & risks
`,
  },
  'art-bible': {
    title: 'Art Bible',
    body: `# Art Bible

## Style pillars
## Color & lighting
## Characters (silhouette, proportions, palette)
## Environments & props
## UI / HUD
## VFX
## Technical constraints (poly/texture budgets, naming, import settings)
## Reference board
`,
  },
  'level-design': {
    title: 'Level Design Doc',
    body: `# Level: <name>

**Purpose / player fantasy:**
**Length:** · **Difficulty curve:**

## Flow (link a *level-flow* board)
## Beats
| # | Beat | Teaches / tests | Notes |
|---|---|---|---|

## Encounters & pacing
## Secrets & rewards
## Greybox checklist
- [ ] Scale & traversal tested
- [ ] Sightlines & landmarks
- [ ] Performance pass
`,
  },
  retro: {
    title: 'Sprint Retrospective',
    body: `# Sprint Retrospective

## What went well
## What didn't
## What we learned
## Action items
- [ ]
`,
  },
  postmortem: {
    title: 'Post-mortem',
    body: `# Post-mortem

## Summary
## Timeline
## What went right
## What went wrong
## Root causes
## Action items
`,
  },
  meeting: { title: 'Meeting notes', body: '# Meeting notes\n\n**Date:** · **Attendees:**\n\n## Agenda\n\n## Decisions\n\n## Action items\n- [ ] \n' },
  'release-checklist': {
    title: 'Release Checklist',
    body: `# Release Checklist

## Build
- [ ] Version bumped & tagged
- [ ] Clean build on all target platforms
- [ ] Symbols archived
## Quality
- [ ] No open S1/S2 bugs
- [ ] Smoke test passed on each platform
- [ ] Performance targets met
- [ ] Save-game compatibility verified
## Store / web
- [ ] Store page, trailer, screenshots updated
- [ ] Age rating & legal text
- [ ] Patch notes written
## Post-launch
- [ ] Monitoring & crash reporting on
- [ ] Hotfix branch ready
`,
  },
};
