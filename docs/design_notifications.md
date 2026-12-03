# Local Notifications

> **Scope:** Notifications the phone shows at a set time while the app is closed: who may schedule one, permission, the shared queue and its limits, what a tap does, and privacy on the lock screen. No server and no push.
> **Version:** 0.1.0
> **Status:** Approved for implementation
> **Prerequisite:** [design_agent.md](design_agent.md) §4.11; [SPEC.md](SPEC.md) §11.1; [design_navigation.md](ui/design_navigation.md) §5.1; [design_building_system.md](design_building_system.md) §9; [PRINCIPLES.md](PRINCIPLES.md) §2.2
> **Location:** `docs/design_notifications.md`

No code exists yet.

## 0. Design Intent

The phone can show a text at a time when the app is not running. The sandbox
cannot do this, so the platform provides it (PRINCIPLES §2.2). It is one
module because the phone has one permission and one limited queue, shared by
everything that wants to reach the user.

It shows text that was written earlier. Nothing runs in the background and
no model is called when a notification appears.

## 1. Goals and Non-Goals

Goals:

- Her wakes' `notify` (design_agent §4.11) reach the user at the set time.
- The user decides whether she may, and can turn it off in one place.
- A tap opens the app and starts her wake turn.

Non-goals, for now:

- Reminders for the user's records and the scripts' `notify` socket. They
  will use this module, but need a reminder field on records first.
- Push from a server, and any background work.
- Buttons, replies, pictures and sounds of our own in a notification.

## 2. Interfaces

```ts
interface Notifications {
  /** Never shows the system's question by itself. */
  permission(): Promise<'granted' | 'denied' | 'not-asked' | 'unsupported'>
  /** Shows the system's question, after a tap by the user only. */
  ask(): Promise<'granted' | 'denied'>
  /** Makes the phone's queue match this source's list. */
  sync(source: 'wakes', wanted: Note[]): Promise<void>
  /** A notification was tapped, also one that started the app. Each tap is delivered once. */
  onTap(listener: (tap: { source: 'wakes'; id: string }) => void): () => void
}

interface Note { id: string; at: number; title: string; body: string }
```

- **The wake store is the truth; the phone's queue is a copy.** `sync` runs
  on every change of her wakes, on every app open, and when the permission,
  the setting or the character changes. What is missing is scheduled, and
  what is not wanted is cancelled. A sync that fails is repeated at the next
  one.
- `title` is her name in the UI language. `body` is her `notify` text, 1 to
  200 characters.
- The library is `expo-notifications`. On web, and where the native module
  is missing, the module reports `unsupported`.

## 3. Rules

1. **Asking.** The system's question appears only after the user taps. The
   first time she sets a wake with `notify`, the chat shows a system item
   ("Let {{name}} send you notifications?") with Allow and Not now. After
   Not now, only settings offer it again.
2. **Setting.** "Notifications from {{name}}", off until allowed. Turning it
   off cancels everything scheduled.
3. **Without permission**, the wake is still set. `wake.set` tells her that
   no notification will appear, so she does not promise one.
4. **Daily wakes.** The next occurrences are scheduled ahead, up to the
   wake's expiry and at most 7, because the app may stay closed.
5. **Her choice, the user's rules** (the author's decision, 2026-12-03).
   She sends when she wants, at any hour. Nothing is blocked by default. The
   user may set hard rules in settings, all off at first:
   - **quiet times**: any number of daily time ranges in which none shows;
   - **at most N a day**;
   - **at least N minutes apart**.

   The platform enforces them, whatever she asks for. A notification a rule
   blocks is not scheduled; when a daily or spacing rule is full, the
   earliest ones stay. Her wake itself is kept. `wake.set` tells her that a
   rule of the user's blocks it, and which one. Changing a rule syncs again,
   so it also blocks or frees what was set earlier; she is told in her next
   moment block. The user may also simply tell her when not to write. That
   is hers to remember and is not enforced.
6. **Her wake limits are settings too.** Self-started turns a day (default
   6) and the gap between them (default 30 minutes), design_agent §4.11,
   cost the user money, so they keep their defaults, and the user may change
   them. A notification belongs to a wake, so they bound it as well. The
   queue holds the 60 soonest notifications (iOS keeps 64).
7. **While the app is open**, no notification shows: the wake fires instead.
8. **A tap** opens the app at Today with Chat above it (navigation §5.1) and
   fires that wake, if it has not fired yet and the limits allow. Opening
   the app another way fires it as a late wake (design_agent §4.11).
   Once fired, its notification is removed from the phone's list.
9. **Switching character** cancels the other character's notifications.
10. **Privacy.** The text may show on the lock screen. Android marks it
    private, so the phone's own setting can hide it. She is told that others
    may see it. Her text is never logged outside the session log and the
    wake file.
11. **Timing is approximate on Android.** Exact alarms need a special
    permission that the store limits to clocks and calendars. The phone may
    show a notification some minutes late.

## 4. Failure Modes and Validation

| Failure | Behaviour |
|---|---|
| Permission denied or taken back | Nothing is scheduled; wakes work as without `notify` |
| The phone drops the queue (restart, update, force stop) | The next app open syncs again; the wake itself still fires when at most 12 hours late |
| The same tap is delivered twice | The wake fires once |
| Time zone or clock changes | The next app open syncs with the new local times |

Tests use a fake phone queue: sync adds, removes and keeps; permission,
the user's rules, daily wakes and taps follow §3. A real phone is checked
in plan_agent's WD.

## 5. Deferred Scope

- Record reminders, and the scripts' `notify` socket.
- Exact alarms.
- Grouping by source, and her picture in a notification.

## 6. Changelog

Full history: [Local Notifications Changelog](changelog/design_notifications.md).
