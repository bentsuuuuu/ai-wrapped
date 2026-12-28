# AI Wrapped

A year-in-review of a person's work with AI coding agents and chat assistants, shown as a sequence of slides and shared as a link.

## Language

### Look

**Design System**:
A named, externally owned set of tokens (color, type, radius, texture) that a Theme is derived from.
_Avoid_: brand kit, style guide

**Theme**:
The whole look of a Wrapped, derived from one Design System and chosen by the person who creates the Wrapped.
_Avoid_: skin, style, color scheme. Not `AppSettings.theme` (`system`/`light`/`dark`), an unused setting that the Theme picker must not be wired to.

**Classic**:
The Theme that carries the original AI Wrapped look; a Wrapped with no chosen Theme is Classic.
_Avoid_: default theme, original theme

**Variant**:
The light or dark rendering of a Theme.
_Avoid_: mode, color mode

**Story Palette**:
The set of colors one slide uses on top of its Theme.
_Avoid_: story theme, slide theme

**Extra**:
A color a Theme needs but its Design System does not define.
_Avoid_: override, custom color

**Contrast gate**:
The minimum contrast between text and what sits under it that every Theme other than Classic must reach, in each Variant and Story Palette.
_Avoid_: accessibility check, a11y test

### Several machines

**Machine**:
One computer that holds logs of coding agents.
_Avoid_: device, host, node

**Snapshot**:
A file with every session recorded from one Machine's own logs, as known when it was exported. Sessions merged from other Machines are not in it.
_Avoid_: backup, dump, export file

**Merge**:
Adding another Machine's Snapshot to this Machine, so that every number here covers both.
_Avoid_: import (the `/import` page, which takes a summary an assistant wrote), sync
