---
type: settings
types:
  - type: character
    folder: characters
    label: Character
    plural: Characters
  - type: plotline
    folder: plotlines
    label: Plotline
    plural: Plotlines
  - type: place
    folder: places
    label: Place
    plural: Places
    color: "#78716c"
  - type: lore
    folder: lore
    label: Lore
    plural: Lore
    color: "#bdbab7"
  - type: organization
    folder: organizations
    label: Organization
    plural: Organizations
    color: "#78716c"
  - type: family
    folder: families
    label: Family
    plural: Families
    color: "#a16207"
  - type: nation
    folder: nations
    label: Nation
    plural: Nations
    color: "#c9c9c9"
  - type: artifact
    folder: artifacts
    label: Artifact
    plural: Artifacts
    color: "#78716c"
  - type: creature
    folder: creatures
    label: Creature
    plural: Creatures
    color: "#78716c"
  - type: event
    folder: events
    label: Event
    plural: Events
    color: "#78716c"
roles:
  primary:
    color: ""
    style: []
    highlight_color: ""
  secondary:
    color: ""
    style: []
    highlight_color: ""
  tertiary:
    color: ""
    style: []
    highlight_color: ""
  incidental:
    color: "#8b8b94"
    style: []
    highlight_color: ""
---

# Codex settings

The writing app changes this file from its ⚙ Settings button in the Codex panel.

- **types**: the kinds of codex entry, in the order the codex lists them. `folder` is the folder under `codex/`.
  A blank `color` uses the built-in color for light or dark mode. `style` is any of text, bold, italic,
  underline, box, highlight, or plain (no color or styling).
- **roles**: the default look for primary, secondary, tertiary and incidental characters.

An entry's own color and look always win, then its primary's look for secondary elements,
then the role default, then the type default.
