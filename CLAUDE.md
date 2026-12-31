# Rules of this repository

## The documentation always reflects the code

A change that an app can see is complete only with its documentation, in the same piece of work.
Do not ask if you must write it: write it.

- The docs of https://tsugo.dev are in the repository `tsugo-lp`, next to this one, in `content/docs`.
- Update the page of the subject, each other page that says something that is not true now, and the entry of the
  version in `content/docs/reference/changes.mdx`. Say which version it needs: "This needs tsugo 0.28.1."
- Compile or run each example before you write it there, and build the site.
- Here, update `CHANGELOG.md`, and also `docs/plan.md`, the `README.md` files and the template of `tsugo new` when they
  speak of it.
