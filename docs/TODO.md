# TODO

## Name every staged handoff by its hash

`bin/stage-handoff.mjs` uses the hash of a directory's path only when another directory already
holds its slug, because 0.4.0 and earlier read nothing but the slug, and a session keeps the hook it
started with when the plugin is updated under it. Under those old versions the second of two
colliding directories still gets nothing, or the other's handoff. Once no session is left on them:
always write the hash name, stop reading the slugs in `hooks/staged-files.mjs` and
`bin/statusline-handoff.sh`, and delete `hooks/fixtures/handoff-resume-0.4.0.mjs` with the tests
that use it.
