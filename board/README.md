# Board

The page of the Tsugo board. The tasks are not in this folder: they are in the database of the page,
in `steps/<id>` and `items/<step>-<number>`.

- `items`: `title`, `note`, `step`, `owner` (`you` or `claude`), `status` (`todo`, `doing` or `done`),
  `order`, `done_at`.
- A task changes to `done` in the same round as its commit.
- The design of each step is in `docs/plan.md`. There is no second list of tasks.
