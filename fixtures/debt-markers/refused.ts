const a = 1; // REPORT(pinned,error,fixed) espalier-debt: pinned (its rule forbids it)
const b = 2; // REPORT(soft,warning) espalier-debt: soft (a warning is not debt)
const c = 3; // REPORT(hard,error) espalier-ignore: hard (an error is not ignored)
const d = 4; // espalier-debt: paid (nothing is reported here any more)
const e = 5; // REPORT(owed,error) espalier-debt: owed
