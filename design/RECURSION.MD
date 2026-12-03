# Recursive directories

A directory contract that holds at any depth, written `[name]+` or
`[name](0..)`, so that a tree of nested routes is structure the espalier owns
and not only something a constraint checks. It is built, and specified in
`docs/`:

| Part | Where |
|---|---|
| The segment, the array capture, matching, occupied instances and what they require | [MATCHING.MD, Recursive directories](../docs/MATCHING.MD#recursive-directories) |
| `(0..)` and the directory that holds the contract | [MATCHING.MD, The parent as a level](../docs/MATCHING.MD#the-parent-as-a-level) |
| A constraint scoped to one instance | [MATCHING.MD, Constraints beneath the contract](../docs/MATCHING.MD#constraints-beneath-the-contract) |
| `{name}+` and `{name}(0..)` in a child directory | [MATCHING.MD, Leading back to the contract](../docs/MATCHING.MD#leading-back-to-the-contract) |
| Constraining the names of steps | [MATCHING.MD, Naming the steps](../docs/MATCHING.MD#naming-the-steps) |
| Declared instances, directories on the way, abstract contracts, declaring the parent | [INSTANCES.MD, Declaring an instance at depth](../docs/INSTANCES.MD#declaring-an-instance-at-depth) |
| Locks, and the order in which freezes and seals are decided | [LOCKS.MD, Beneath a recursive directory](../docs/LOCKS.MD#beneath-a-recursive-directory) |

It relies on [quoted text](../docs/MATCHING.MD#literal-names) for real
directories named with brackets; see [QUOTING.MD](QUOTING.MD).

This document keeps the reasons that the specification does not state, and
what is not built.

## Why it has this shape

**Recursion is a structural node.** Instances, abstract contracts,
requiredness, `create`, freezes, seals and generated guidance are all defined
in terms of ownership. A contract that takes part in ownership gets them at
any depth with few rules of its own; a constraint, which owns nothing, could
have got none.

**A loop, not a wildcard.** A constraint's `[...path]` skips segments and is
matched from both ends. A recursive directory is one contract that may contain
itself, so the walk decides at every level, from what is declared there,
whether a segment is a child of the contract or one more step. Every file
still has one owner, found in one walk. In the source the trie stays a tree:
the loop is a mark the matcher follows, and a level's children are offered
beside a directory's own by reference.

**Its own spelling.** A path containing `[...name]` remains a constraint, so
the path alone still classifies every rule module. The repetition stands after
the brackets, where a mask writes it after the element it repeats, which
leaves a mask or case style its usual place inside them.

**An instance is an occupied directory.** A directory with none of the
contract's files is a legitimate path to deeper ones, so only owned files
occupy a directory. That is what makes a contract's required files all or
nothing without a rule of its own, and why a stray file does not turn a
directory into an incomplete instance.

**Every level is optional as a whole.** Nothing at a level is demanded unless
the level is an instance. A module in the parent that refines a contract leaf
follows that too, so guidance for a root file does not force a root instance.
A level is made mandatory by declaring it.

**The parent is declared by naming the contract it holds.** The class is the
subdirectory and the instance is the directory around it, which is what depth
zero means.

**One module speaks for every level.** Outside a recursive contract a
directory and its contract's directory at that level speak in turn. Here the
contract's module is the least specific statement beneath its parent, and
comes after every real directory. Otherwise a sealed contract could be
reopened only one directory at a time.

**Brackets introduce a name; braces never do.** `{segment}+` is the contract
named `segment`, used again, as `{provider}` is a captured text, used again.
Its repetition says whether the child is a level; the contract's says whether
the parent is.

## Refused for now

These combinations compile to an error with a message of their own. Each is a
declaration at depth meeting a way back, and none has been needed:

- a static child that leads back, named with something beneath it inside a
  declared instance of the contract;
- a step named beneath a directory that refines or restates a child that
  leads back;
- a directory module inside a child for one of the contract's own
  directories, such as `@[slot]/components/`;
- a declaration or path directory inside a named instance of an enclosing
  contract, or with a placeholder anywhere on the way;
- `abstract` on a rule or a directory inside the contract, as opposed to on
  the contract's own module.

## Deferred

- Rule modules in a way back's directory, refining the contract for the levels
  reached through it, such as routes inside a slot.
- One contract used from two unrelated places in the tree. It is written
  twice.
- A declaration for a family of directories, through a placeholder on the way.
- A back-reference to one segment of the capture, such as the last.
- More than one recursive segment in a path.
- Depth limits, such as `[segment](..3)`. The walk would carry a count, and
  what a child directory means below a minimum depth is undecided.

## Open

- Whether the layout in generated guidance lists declared instances as a tree
  or as flat paths once there are many.
- Whether a contract can refuse path directories, for a layout in which every
  level must be an endpoint.
