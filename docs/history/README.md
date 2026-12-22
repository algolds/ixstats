# Documentation history

**Last updated:** 2026-12-21

Runbooks that code, tests or open work still point at. **Nothing here describes the current system**: start from the
[documentation hub](../README.md) for that.

| Document | Kept because |
|---|---|
| [operations/release-1.5.9-maps-lore.md](operations/release-1.5.9-maps-lore.md) | One-off steps of the next release; not run yet |
| [operations/wikios-v1-cutover.md](operations/wikios-v1-cutover.md) | The WikiOS launch ran 2026-10-26/27; its deferred takeover steps have not |
| [operations/deploy-realm-time-2026-10.md](operations/deploy-realm-time-2026-10.md) | Order of the realm time SQL, which a test checks against `scripts/migrations/2026-10-realm-time/` |

## Reading a retired document

The other retired specs, plans, audits and runbooks, and `scripts/archive/`, left the repository on 2026-12-21. Git
keeps them. Older docs and the changelog may still name one; read it with:

```bash
git ls-tree -r --name-only 9503c02d1 docs/history scripts/archive   # the full list
git show 9503c02d1:docs/history/<path>
```

**Policy** ([contributing.md](../processes/contributing.md#archiving-documentation)): delete a doc when it is finished,
superseded or obsolete. Move it here only while code, a test or open work still needs it.
