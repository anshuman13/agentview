# Voice and tone

UI text is short, plain and in sentence case. The one extra line is the limit.

## Labels
- Sentence case, plain words, second person. No exclamation marks, no em dashes; a middle dot joins hints
  ("Enter saves · Esc cancels").
- Labels are short verbs: "New", "Pin", "Copy link", "Mark as unread". In progress ends in an ellipsis: "Saving…".

```do
Copy link
```

```dont
Click Here To Copy The Link!
```

## Value as meta
- Settings rows stay title and value; the value is the meta ("Away", "Off", "DMs and 3 channels").
- No "how it works" prose on the page.

```do
Away
```

```dont
You are currently away
```

## Status words
- Outcomes are nouns in sentence case: Sent, Failed, Skipped, Waiting, Edited. Counts as "1 sent", "2 failed".
- "Needs you" is the only phrase for something waiting on the user's reply or decision: Sessions chat states and
  runs, and the push for a Slack ask tagged `needs-you`, never a task. On the desktop Mordin has no Needs you list; the
  phone's Home has a Needs you group with the chats that ask, the asks from people and the tasks to confirm. Suggested tasks, meeting actions and
  person rows say "To review", wiki pages "Needs review", held autopilot replies "Held". Use them as Badges, not in
  prose.
- Reasons are under 6 words in meta: "someone else answered", "second ask in 3 days".
- Times are relative within today ("14:20"), a weekday beyond ("Tue").

```do
example: status-badges
```

```dont
example: status-prose
```

## Errors
- An error says what failed, then what state things are in or what to do, in one line at most:
  "Could not save the note. Your text is still here." "Could not send. Nothing was sent, try again."

```do
Could not send. Nothing was sent, try again.
```

```dont
Error: request failed (500)
```

## Buttons and confirms
- A confirm states the consequence: "Delete this chat? This cannot be undone." "Archive the worktree? No commits are lost."
- The confirm button repeats the verb ("Delete"), never "OK" or "Yes".
- An empty state says what appears there and how it gets there, in one line: "Chats you pin show here."

```do
Delete this chat? This cannot be undone.
```

```dont
Are you sure?
```
