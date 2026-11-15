# TODO

## Staged handoff names can collide

`cwdSlugs` (`hooks/handoff-resume.mjs`) names a staged handoff by its cwd with `/`, and in the
second spelling `.` too, turned into `-`. Different directories can share a name: `/a/b-c` and
`/a-b/c` both become `-a-b-c`, and `/a/.b` meets `/a/-b` in the dotted spelling. A handoff staged
in one is then delivered to a session in the other. The skill (`skills/`) and the statusline badge
(`bin/statusline-handoff.sh`) compute the same name, so a fix changes all three together: name the
file by a hash of the resolved cwd, record the cwd inside it and check it before delivering, and
keep reading the old names for a release. (filed 2026-11-15 from automated review)
