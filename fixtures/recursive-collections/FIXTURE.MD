# Collections in a recursive directory

Pins MATCHING.MD "What an instance requires": a dynamic leaf of a recursive
contract is a collection per instance, counted by `minMatches`. `notes/a/`
has two notes; `notes/a/b/` is an instance of its own with one, and is
reported; `notes/c/` holds only a directory, so it is a path directory and
requires nothing, while `notes/c/d/` has two.
