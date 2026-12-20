# Group declarations that leave placeholders bare or narrow them

Pins INSTANCES.MD "Declaring a group" and "Narrowing a group". One migration
rule groups its steps by feature, and each feature is declared three ways:

- `00001[step]_[name].[kind]{,.[role]}.sql` leaves every other placeholder
  bare. It takes the rule's constraints and admits every file of the group,
  the grant included, so `0001` reports nothing. Adding a kind to the rule
  would not rename it.
- `00002[step]_[name].[kind={schema,tables}]{,.[role]}.sql` narrows `kind`.
  Its tables step is admitted; its grant is owned by the rule all the same,
  and is `outside_declared_group`, naming the declaration to widen. `explain`
  marks the declaration `outside` for that file and not for `0001`'s grant.
- `00003[step=00]_[name@snake].[kind={schema}]{,.[role@snake]}.sql`
  writes the rule's own masks and styles and narrows `kind` to one name, which
  a list may hold only in a declaration. Its only file is a grant, so it is
  outside, and since only admitted files count toward a required group, the
  group is also `missing_required_group`.

A narrowing that only reported files and still counted them would pass the
third case with one issue; one that ignored narrowings would pass all three.
