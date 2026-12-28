---
status: accepted
---

# Machines are merged session by session, and a new Snapshot replaces the old one

To cover several Machines in one wrapped, each one exports a Snapshot: a file with all its sessions, which the user carries to the main Machine and merges there. A new Snapshot takes the place of everything that Machine had before. Sessions are not matched one by one against the old Snapshot.

We chose sessions over daily totals because totals can't be moved to another time zone, can't tell how much of the active time overlapped, and can't show that the same log was counted on two Machines.

We chose replacing over adding because nothing identifies a session reliably across two exports. Every Kimi session has the id `wire`, in a file named `wire.jsonl`. Every Hermes session is in one `state.db`. Cursor's start time can follow the file's modification time, so it moves when the session goes on, and an added session would count twice.

## Considered Options

- **Export daily totals.** Rejected for the reasons above, although the file would be smaller and say less.
- **Add new sessions and update known ones.** Rejected: it needs an identity that not every agent's logs give.
- **A shared folder or a server that every Machine writes to.** Rejected: more to run and to protect, for a file that is moved now and then.

## Consequences

- A Snapshot that lacks any session the old one had is refused unless the user passes `--replace`. This also catches another Machine with the same name. The check counts sessions per log and id, without start times, so it can miss a lost Kimi session when a new one takes its place.
- A Snapshot exported before the one already merged is refused the same way.
- A log that was copied to another Machine counts once, recognised by agent, file name, session id and start time. This only applies between Machines, never within one. It can miss Cursor sessions. When both copies have the same number of messages the main Machine's counts, so a copied Hermes or Goose session that went on elsewhere keeps its old numbers, and a copied Claude log that was also forked can count some messages twice. A Machine's own scan uses a similar check when a log disappears to tell whether it moved or was deleted.
- A Machine is known by its name. After a rename, the old name has to be removed by hand.
- A Snapshot has only the Machine's own sessions, so a new main Machine needs every Snapshot merged again.
- Costs stay as the exporting Machine computed them.
